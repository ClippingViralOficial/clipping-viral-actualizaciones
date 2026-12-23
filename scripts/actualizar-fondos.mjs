/**
 * Biblioteca automática de fondos de Clipping Music (corre en GitHub Actions, sin la PC del dueño).
 *
 * 1. Baja la lista actual (fondos.json) del release "fondos-v1".
 * 2. Busca videos nuevos en Pixabay (conciertos, luces, multitudes, festivales…), en horizontal,
 *    de 8 a 60 segundos, que todavía no estén en la biblioteca.
 * 3. Cada video se corta en 3 partes verticales (izquierda, centro, derecha) de 720×1280, sin sonido,
 *    de hasta 30 s: así cada video da 3 fondos distintos.
 * 4. Sube los fondos nuevos al release y actualiza fondos.json. El programa los ve solo.
 *
 * Variables: PIXABAY_KEY (secreto del repositorio), GH_TOKEN (lo pone GitHub), NUEVOS (videos por vez).
 * Nunca imprime la clave.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const REPO = process.env.GITHUB_REPOSITORY || 'ClippingViralOficial/clipping-viral-actualizaciones'
const RELEASE = 'fondos-v1'
const KEY = process.env.PIXABAY_KEY || ''
const NUEVOS = Math.max(1, Math.min(20, Number(process.env.NUEVOS) || 8))
/**
 * Tope de la biblioteca. Al pasarlo se borran los fondos más viejos: así la biblioteca siempre se
 * renueva (lo nuevo entra y lo viejo sale) y nunca crece sin control.
 */
const MAXIMO = 600
const WORK = join(process.cwd(), 'trabajo-fondos')

/** Temas que van con Clipping Music (noche, conciertos, luces). Cada semana se empieza por otro. */
const BUSQUEDAS = [
  // Conciertos y luces de noche.
  'concert crowd', 'concert lights', 'festival crowd night', 'phone flashlights concert', 'stage lights',
  'rave party', 'dj crowd', 'crowd hands up', 'neon lights night', 'live music stage', 'stadium crowd', 'nightclub dancing',
  // Baile: reggaetón, música mexicana y latina.
  'woman dancing reggaeton', 'women dancing party', 'latin dance woman', 'girl dancing club', 'woman dancing night',
  'mexican dance', 'mexican folk dance', 'mariachi', 'cumbia dance', 'salsa dancing', 'couple dancing latin', 'dancer silhouette',
  // Otros de noche.
  'night city lights', 'fireworks night', 'city night traffic', 'lanterns night', 'candles dark', 'rain window night',
  'car lights night road', 'smoke light beam',
]
/** Los temas principales (conciertos y baile): van primero cada semana. */
const PRINCIPALES = 24

/**
 * Pixabay a veces devuelve videos que no tienen nada que ver (un flamenco al buscar «baile»). Por eso un
 * video solo entra si sus etiquetas contienen TODAS las palabras importantes del tema (por su raíz:
 * «danc» vale para dance, dancing y dancer) y ninguna de la lista de temas que no van.
 */
const GENERICAS = new Set(['woman', 'women', 'girl', 'couple', 'night', 'up', 'live', 'dark', 'road', 'window', 'beam', 'silhouette', 'latin', 'mexican', 'folk', 'reggaeton', 'party', 'club'])
const PROHIBIDAS = ['flamingo', 'bird', 'animal', 'nature', 'galaxy', 'planet', 'moon', 'space', 'forest', 'beach', 'flower', 'plant', 'insect', 'fish', 'tree', 'office', 'business', 'computer', 'food']
const raiz = (palabra) => palabra.toLowerCase().replace(/[^a-z]/g, '').slice(0, 4)
function encaja(tema, etiquetas) {
  const tags = String(etiquetas || '').toLowerCase()
  const raices = tags.split(/[,\s]+/).filter(Boolean).map(raiz)
  if (PROHIBIDAS.some((mala) => raices.includes(raiz(mala)) && tags.includes(mala))) return false
  const importantes = tema.split(/\s+/).filter((w) => !GENERICAS.has(w.toLowerCase())).map(raiz).filter((r) => r.length >= 2)
  if (!importantes.length) return true
  return importantes.every((r) => raices.some((t) => t.startsWith(r) || r.startsWith(t) && t.length >= 3))
}

if (!KEY) {
  console.error('Falta el secreto PIXABAY_KEY en el repositorio. Guárdalo con el script «52 Guardar clave Pixabay».')
  process.exit(1)
}

// Con la salida a la vista (stdio inherit) execFileSync devuelve null: se trata como texto vacío.
const run = (cmd, args, opts = {}) => String(execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], ...opts }) ?? '')

async function pixabay(q, page) {
  const url = new URL('https://pixabay.com/api/videos/')
  url.search = new URLSearchParams({ key: KEY, q, per_page: '50', page: String(page), safesearch: 'true', order: 'popular' }).toString()
  const res = await fetch(url)
  if (res.status === 429) {
    await new Promise((r) => setTimeout(r, 65_000))
    return pixabay(q, page)
  }
  // El mensaje de error nunca incluye la dirección (lleva la clave).
  if (!res.ok) throw new Error(`Pixabay respondió ${res.status} al buscar «${q}»`)
  return (await res.json()).hits ?? []
}

async function bajar(url, destino) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`No se pudo bajar el video (${res.status})`)
  writeFileSync(destino, Buffer.from(await res.arrayBuffer()))
}

function duracion(file) {
  const out = run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file])
  return Number(out.trim()) || 0
}

/** Brillo medio de un video (0 a 255): descarta los que salen casi negros o quemados en blanco. */
function brillo(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'fps=1,scale=32:18,format=gray', '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 })
  if (!raw.length) return 80
  let sum = 0
  for (const value of raw) sum += value
  return sum / raw.length
}

/**
 * Cuánto "pasa" en un video vertical: movimiento entre cuadros + detalle de la imagen.
 * Un lado vacío (cielo, pared, barandal) da poco; donde está la persona bailando da mucho.
 */
function accion(file) {
  const W = 24
  const H = 42
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-t', '30', '-vf', `fps=4,scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 })
  const size = W * H
  const frames = Math.floor(raw.length / size)
  if (frames < 2) return 0
  let movimiento = 0
  let detalle = 0
  for (let f = 0; f < frames; f++) {
    let sum = 0
    let sq = 0
    for (let i = 0; i < size; i++) {
      const v = raw[f * size + i]
      sum += v
      sq += v * v
      if (f > 0) movimiento += Math.abs(v - raw[(f - 1) * size + i])
    }
    const media = sum / size
    detalle += Math.sqrt(Math.max(0, sq / size - media * media))
  }
  return movimiento / (size * (frames - 1)) + 0.15 * (detalle / frames)
}

/** De los cortes de un mismo video, se quedan solo los que tienen al menos 55 % de la acción del mejor. */
function mejoresCortes(archivos) {
  const puntos = archivos.map((file) => ({ file, p: accion(file) }))
  const mejor = Math.max(...puntos.map((x) => x.p))
  return puntos.filter((x) => x.p >= mejor * 0.55).map((x) => x.file)
}

/** Corta un video horizontal en 3 verticales de 720×1280 (hasta 30 s, sin sonido). */
function cortar(origen, salidas) {
  const posiciones = ['0', '(iw-ow)/2', 'iw-ow']
  salidas.forEach((salida, i) => {
    run('ffmpeg', [
      '-v', 'error', '-y', '-i', origen, '-t', '30', '-an',
      '-vf', `crop=ih*9/16:ih:${posiciones[i]}:0,scale=720:1280:flags=lanczos,fps=30,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '27', '-profile:v', 'high', '-movflags', '+faststart', salida,
    ])
  })
}

async function main() {
  mkdirSync(WORK, { recursive: true })
  const listaPath = join(WORK, 'fondos.json')
  run('gh', ['release', 'download', RELEASE, '--repo', REPO, '--pattern', 'fondos.json', '--dir', WORK, '--clobber'])
  const lista = JSON.parse(readFileSync(listaPath, 'utf8'))
  if (!Array.isArray(lista)) throw new Error('fondos.json no es una lista')
  // Modo limpieza: quita de la biblioteca los videos indicados (por su código, ej. px-15922) y sus archivos.
  const quitar = new Set((process.env.QUITAR || '').split(',').map((g) => g.trim()).filter(Boolean))
  if (quitar.size) {
    const fuera = lista.filter((item) => quitar.has(String(item.g)))
    const quedan = lista.filter((item) => !quitar.has(String(item.g)))
    writeFileSync(listaPath, JSON.stringify(quedan))
    run('gh', ['release', 'upload', RELEASE, '--repo', REPO, '--clobber', listaPath], { stdio: ['ignore', 'inherit', 'inherit'] })
    for (const item of fuera) {
      try {
        run('gh', ['release', 'delete-asset', RELEASE, item.f, '--repo', REPO, '--yes'], { stdio: ['ignore', 'inherit', 'inherit'] })
      } catch {}
    }
    console.log(`Quitados ${fuera.length} fondos (${quitar.size} videos). Quedan ${quedan.length}.`)
    return
  }
  // Modo revisión: vuelve a medir los cortes de Pixabay ya subidos y quita los lados vacíos.
  if (process.env.REVISAR === '1') {
    const grupos = new Map()
    for (const item of lista) if (item.s === 'pixabay') grupos.set(item.g, [...(grupos.get(item.g) ?? []), item])
    const fuera = []
    for (const [g, items] of grupos) {
      if (items.length < 2) continue
      const archivos = []
      for (const item of items) {
        const destino = join(WORK, item.f)
        try {
          run('gh', ['release', 'download', RELEASE, '--repo', REPO, '--pattern', item.f, '--dir', WORK, '--clobber'])
          archivos.push(destino)
        } catch {}
      }
      if (archivos.length < 2) continue
      const buenas = new Set(mejoresCortes(archivos).map((file) => file.split(/[\\/]/).pop()))
      for (const item of items) if (!buenas.has(item.f)) fuera.push(item)
      console.log(`${g}: se quedan ${buenas.size} de ${items.length}`)
    }
    const nombres = new Set(fuera.map((item) => item.f))
    const quedan = lista.filter((item) => !nombres.has(item.f))
    writeFileSync(listaPath, JSON.stringify(quedan))
    run('gh', ['release', 'upload', RELEASE, '--repo', REPO, '--clobber', listaPath], { stdio: ['ignore', 'inherit', 'inherit'] })
    for (const item of fuera) {
      try {
        run('gh', ['release', 'delete-asset', RELEASE, item.f, '--repo', REPO, '--yes'], { stdio: ['ignore', 'inherit', 'inherit'] })
      } catch {}
    }
    console.log(`Revisión lista: quitados ${fuera.length} cortes sin acción. Quedan ${quedan.length}.`)
    return
  }
  const usados = new Set(lista.map((item) => String(item.g)))
  let numero = Math.max(0, ...lista.map((item) => Number(String(item.f).match(/\d+/)?.[0] ?? 0))) + 1
  const faltan = NUEVOS

  // Se empieza por un tema distinto cada semana y se van tomando videos variados de cada uno.
  const semana = Math.floor(Date.now() / (7 * 86_400_000))
  // Primero los de conciertos y luces (el estilo de Clipping Music), después el resto, cada semana en otro orden.
  const girar = (lista) => lista.map((_, i) => lista[(i + semana * 3) % lista.length])
  const elegidosTemas = (process.env.TEMAS || '').split(',').map((t) => t.trim()).filter(Boolean)
  // Si se pidieron temas (por ejemplo, solo baile), se usan esos; si no, primero los principales.
  const temas = elegidosTemas.length ? elegidosTemas : [...girar(BUSQUEDAS.slice(0, PRINCIPALES)), ...girar(BUSQUEDAS.slice(PRINCIPALES))]
  const elegidos = []
  for (const tema of temas) {
    if (elegidos.length >= faltan) break
    for (const page of [1, 2]) {
      const hits = await pixabay(tema, page)
      const buenos = hits.filter((hit) => {
        const v = hit.videos?.large?.url ? hit.videos.large : hit.videos?.medium
        return v?.url && v.width > v.height && v.height >= 720 && hit.duration >= 8 && hit.duration <= 60 && !usados.has(`px-${hit.id}`) && encaja(tema, hit.tags)
      })
      // Máximo 2 por tema en cada vuelta, para que la biblioteca no se llene de lo mismo.
      for (const hit of buenos.slice(0, 2)) {
        if (elegidos.length >= faltan) break
        usados.add(`px-${hit.id}`)
        elegidos.push({ hit, tema })
      }
      if (buenos.length) break
    }
  }
  console.log(`Videos nuevos elegidos: ${elegidos.length}`)

  const nuevos = []
  const archivos = []
  for (const { hit, tema } of elegidos) {
    const v = hit.videos.large?.url ? hit.videos.large : hit.videos.medium
    const origen = join(WORK, `px-${hit.id}.mp4`)
    try {
      await bajar(v.url, origen)
      const luz = brillo(origen)
      if (luz < 24 || luz > 200) {
        console.log(`Descartado px-${hit.id} (${tema}): brillo ${luz.toFixed(0)}`)
        continue
      }
      const salidas = [0, 1, 2].map((k) => join(WORK, `f${numero + k}.mp4`))
      cortar(origen, salidas)
      const buenas = mejoresCortes(salidas)
      for (const salida of buenas) {
        const d = Number(duracion(salida).toFixed(2))
        if (!existsSync(salida) || statSync(salida).size < 50_000 || d < 5) throw new Error('corte vacío')
        const f = salida.split(/[\\/]/).pop()
        nuevos.push({ f, d, by: String(hit.user || 'Pixabay').slice(0, 60), g: `px-${hit.id}`, s: 'pixabay' })
        archivos.push(salida)
      }
      numero += 3
      console.log(`Listo px-${hit.id} (${tema}) → ${buenas.length} de 3 cortes con acción`)
    } catch (error) {
      console.log(`Saltado px-${hit.id}: ${error.message}`)
    }
  }
  if (!nuevos.length) {
    console.log('No hubo fondos nuevos esta vez.')
    return
  }
  // Primero los videos y al final la lista: el programa nunca ve un fondo que todavía no está subido.
  for (let i = 0; i < archivos.length; i += 10) {
    run('gh', ['release', 'upload', RELEASE, '--repo', REPO, '--clobber', ...archivos.slice(i, i + 10)], { stdio: ['ignore', 'inherit', 'inherit'] })
  }
  // Renovación: si se pasa del tope, salen los videos más viejos (los primeros de la lista), completos.
  let todos = [...lista, ...nuevos]
  const viejos = []
  while (todos.length > MAXIMO) {
    const g = todos[0].g
    viejos.push(...todos.filter((item) => item.g === g))
    todos = todos.filter((item) => item.g !== g)
  }
  writeFileSync(listaPath, JSON.stringify(todos))
  run('gh', ['release', 'upload', RELEASE, '--repo', REPO, '--clobber', listaPath], { stdio: ['ignore', 'inherit', 'inherit'] })
  for (const item of viejos) {
    try {
      run('gh', ['release', 'delete-asset', RELEASE, item.f, '--repo', REPO, '--yes'], { stdio: ['ignore', 'inherit', 'inherit'] })
    } catch {}
  }
  console.log(`Biblioteca actualizada: ${lista.length} → ${todos.length} fondos (${nuevos.length} nuevos, ${viejos.length} viejos fuera).`)
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
