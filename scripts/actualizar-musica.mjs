/**
 * Biblioteca de música y efectos sin derechos de autor para Clipping Editor (corre en GitHub Actions).
 *
 * Solo usa audio con licencia CC0 o dominio público (no pide dar crédito y se puede usar en TikTok
 * y con fines comerciales). Lo busca en Openverse (el buscador abierto de contenido libre), lo pasa
 * a MP3, lo normaliza de volumen y lo sube al release "musica-v1" con su lista musica.json.
 * El programa ve las canciones nuevas solo.
 *
 * Variables: GH_TOKEN (lo pone GitHub), NUEVAS (por categoría y por vez), QUITAR (ids a sacar).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const REPO = process.env.GITHUB_REPOSITORY || 'ClippingViralOficial/clipping-viral-actualizaciones'
const RELEASE = 'musica-v1'
let NUEVAS = Math.max(1, Math.min(30, Number(process.env.NUEVAS) || 30))
const QUITAR = String(process.env.QUITAR || '').split(',').map((s) => s.trim()).filter(Boolean)
const WORK = join(process.cwd(), 'trabajo-musica')
/** Tope por categoría: al pasarlo salen las más viejas. */
const TOPE = 60
const LICENCIAS = new Set(['cc0', 'pdm'])

/** Categorías del editor. `efecto`: sonidos cortos; el resto, música (de 20 s a 5 min). */
const CATEGORIAS = [
  { id: 'tendencia', nombre: 'Tendencia', q: ['hip hop beat', 'trap', 'electronic dance', 'upbeat pop', 'edm'] },
  { id: 'latina', nombre: 'Latina', q: ['reggaeton', 'latin', 'dembow', 'salsa', 'bachata'] },
  { id: 'regional', nombre: 'Regional mexicana', q: ['mariachi', 'cumbia', 'mexican', 'ranchera', 'spanish guitar'] },
  { id: 'phonk', nombre: 'Phonk', q: ['phonk', 'drift', 'bass heavy', 'cowbell'] },
  { id: 'motivacion', nombre: 'Motivación', q: ['epic', 'inspirational', 'cinematic', 'uplifting', 'orchestral'] },
  { id: 'suspenso', nombre: 'Suspenso', q: ['suspense', 'tension', 'dark ambient', 'horror', 'mystery'] },
  { id: 'comedia', nombre: 'Comedia', q: ['funny', 'comedy', 'quirky', 'cartoon', 'silly'] },
  { id: 'chill', nombre: 'Chill', q: ['lofi', 'chill', 'relax', 'ambient piano', 'acoustic'] },
  { id: 'efectos', nombre: 'Efectos de sonido', efecto: true, q: ['whoosh', 'swoosh', 'pop', 'laugh', 'notification', 'boom', 'applause', 'camera shutter', 'cash register', 'drum roll', 'ding', 'record scratch', 'glitch', 'heartbeat', 'punch', 'riser'] },
]

const run = (cmd, args, opts = {}) => String(execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], ...opts }) ?? '')
// Tope total de búsqueda: pasado este tiempo se publica lo que se juntó (el trabajo tiene 40 min).
const LIMITE = Date.now() + 22 * 60_000
let limiteOpenverse = false
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Con la clave gratis (secretos OPENVERSE_CLIENT_ID/SECRET) el límite diario es mucho mayor. Sin clave, modo anónimo. */
let tokenOpenverse = null
async function prepararClave() {
  const id = process.env.OPENVERSE_CLIENT_ID
  const secreto = process.env.OPENVERSE_CLIENT_SECRET
  if (!id || !secreto) return console.log('Openverse: sin clave, modo anónimo (límite bajo).')
  try {
    const res = await fetch('https://api.openverse.org/v1/auth_tokens/token/', {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'FullCircleClipping-Biblioteca/1.0' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secreto }),
    })
    if (!res.ok) return console.log(`Openverse: la clave no funcionó (HTTP ${res.status}); ¿falta confirmar el correo? Sigo en modo anónimo.`)
    tokenOpenverse = (await res.json()).access_token || null
    console.log(tokenOpenverse ? 'Openverse: usando la clave (límite alto).' : 'Openverse: respuesta sin token, modo anónimo.')
  } catch (error) {
    console.log('Openverse: no se pudo usar la clave (' + error.message + '), modo anónimo.')
  }
}

async function openverse(q, efecto, page) {
  const url = new URL('https://api.openverse.org/v1/audio/')
  // Ojo: el filtro «category» de Openverse deja la búsqueda en 0; se filtra por duración aquí.
  url.search = new URLSearchParams({ q: efecto ? q : `${q} music`, license: 'cc0,pdm', page_size: '20', page: String(page), mature: 'false' }).toString()
  for (let intento = 0; intento < 4; intento++) {
    const headers = { 'user-agent': 'FullCircleClipping-Biblioteca/1.0 (+https://fullcircleclipping.com)' }
    if (tokenOpenverse) headers.authorization = `Bearer ${tokenOpenverse}`
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers })
    if (res.status === 429) {
      // Límite de Openverse sin cuenta: se para la búsqueda y se publica lo juntado (mañana sigue).
      limiteOpenverse = true
      console.log(`Openverse pidió esperar (límite diario) al buscar «${q}»: se publica lo que hay.`)
      return []
    }
    if (!res.ok) throw new Error(`Openverse respondió ${res.status} al buscar «${q}»`)
    return (await res.json()).results ?? []
  }
  return []
}

function bajarLista() {
  mkdirSync(WORK, { recursive: true })
  try {
    run('gh', ['release', 'view', RELEASE, '--repo', REPO])
  } catch {
    run('gh', ['release', 'create', RELEASE, '--repo', REPO, '--title', 'Biblioteca de música (CC0)', '--notes', 'Música y efectos de sonido CC0 / dominio público para Clipping Editor. Se actualiza sola.'])
  }
  try {
    run('gh', ['release', 'download', RELEASE, '--repo', REPO, '--pattern', 'musica.json', '--dir', WORK, '--clobber'])
    return JSON.parse(readFileSync(join(WORK, 'musica.json'), 'utf8'))
  } catch {
    return []
  }
}

/** Diagnóstico: muestra qué responde Openverse y si se pueden bajar los archivos, sin subir nada. */
async function diagnostico() {
  const variantes = [
    { q: 'cumbia' },
    { q: 'cumbia', license: 'cc0' },
    { q: 'cumbia', license: 'cc0,pdm' },
    { q: 'music', category: 'music' },
    { q: 'whoosh', license_type: 'commercial' },
    { q: 'whoosh', license: 'cc0', category: 'sound_effect' },
    { q: 'hip hop', license: 'cc0', source: 'jamendo' },
    { q: 'beat', license: 'cc0', source: 'freesound' },
    { q: 'music', license: 'cc0', source: 'wikimedia_audio' },
  ]
  for (const v of variantes) {
    const url = new URL('https://api.openverse.org/v1/audio/')
    url.search = new URLSearchParams({ page_size: '20', ...v }).toString()
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': 'FullCircleClipping-Biblioteca/1.0 (+https://fullcircleclipping.com)' } })
    const texto = await res.text()
    let n = '?', ej = ''
    try { const j = JSON.parse(texto); n = `${(j.results ?? []).length}/${j.result_count}`; ej = (j.results ?? []).slice(0, 3).map((r) => `${r.license}:${r.source}:${Math.round((r.duration || 0) / 1000)}s:${r.url ? new URL(r.url).host : '-'}`).join(' ; ') } catch {}
    console.log(`[diag] ${JSON.stringify(v)} → ${res.status} ${n} ${ej} ${res.ok ? '' : texto.slice(0, 200)}`)
    await sleep(2500)
  }
  const r0 = await fetch('https://api.openverse.org/v1/audio/?q=piano&license=cc0&page_size=5', { headers: { 'user-agent': 'FullCircleClipping-Biblioteca/1.0' } }).then((r) => r.json()).catch(() => ({}))
  for (const r of (r0.results ?? []).slice(0, 3)) {
    try { const d = await fetch(r.url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) }); console.log(`[diag] bajar ${r.source} → ${d.status} ${(await d.arrayBuffer()).byteLength} bytes`) } catch (e) { console.log('[diag] bajar error ' + e.message) }
  }
}

async function main() {
  if (process.env.DIAGNOSTICO === '1') return diagnostico()
  await prepararClave()
  const limpio = (t) => String(t || 'Sin título').replace(/\.(wav|mp3|flac|ogg|oga|aiff?|m4a)$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 80) || 'Sin título'
  let lista = bajarLista().map((x) => ({ ...x, t: limpio(x.t) }))
  const vistos = new Set(lista.map((x) => x.id))
  if (QUITAR.length) {
    for (const id of QUITAR) {
      const item = lista.find((x) => x.id === id)
      if (!item) continue
      try { run('gh', ['release', 'delete-asset', RELEASE, item.f, '--repo', REPO, '--yes']) } catch {}
    }
    lista = lista.filter((x) => !QUITAR.includes(x.id))
  }
  // Mientras se llena (corre cada 6 h) busca hasta 30 por categoría. Ya llena, solo actúa los lunes
  // (hora de México) y cambia 10 viejas por 10 nuevas en cada categoría. A mano (Actions) corre siempre.
  const llena = CATEGORIAS.every((cat) => lista.filter((x) => x.c === cat.id).length >= TOPE)
  const lunes = new Date(Date.now() - 6 * 3_600_000).getUTCDay() === 1
  if (llena && process.env.GITHUB_EVENT_NAME === 'schedule') {
    if (!lunes) return console.log('Biblioteca llena: solo se renueva los lunes. Nada que hacer hoy.')
    if (Number(new Date(Date.now() - 6 * 3_600_000).getUTCHours()) >= 6) return console.log('Biblioteca llena: la renovación del lunes ya se hizo en la primera pasada.')
    NUEVAS = 10
  }
  console.log(llena ? `Biblioteca llena: se cambian ${NUEVAS} viejas por nuevas por categoría.` : `Llenando la biblioteca: hasta ${NUEVAS} nuevas por categoría.`)
  const nuevos = []
  const semana = Math.floor(Date.now() / (7 * 86_400_000))
  // Cada día empieza por otra categoría, para que todas se llenen aunque haya límite.
  const dia = Math.floor(Date.now() / 86_400_000)
  const orden = CATEGORIAS.map((_, i) => CATEGORIAS[(i + dia) % CATEGORIAS.length])
  for (const cat of orden) {
    if (limiteOpenverse || Date.now() > LIMITE) break
    let agregadas = 0
    const temas = [...cat.q.slice(semana % cat.q.length), ...cat.q.slice(0, semana % cat.q.length)]
    for (const tema of temas) {
      if (agregadas >= NUEVAS || Date.now() > LIMITE || limiteOpenverse) break
      for (let page = 1; page <= 2 && agregadas < NUEVAS && !limiteOpenverse; page++) {
        let resultados = []
        try {
          resultados = await openverse(tema, cat.efecto, page)
        } catch (error) {
          console.log(String(error.message))
          break
        }
        for (const r of resultados) {
          if (agregadas >= NUEVAS) break
          const id = `ov-${String(r.id).replace(/[^\w]/g, '').slice(0, 12)}`
          if (vistos.has(id)) continue
          if (!LICENCIAS.has(String(r.license).toLowerCase())) continue
          const segundos = (Number(r.duration) || 0) / 1000
          if (cat.efecto ? !(segundos > 0.2 && segundos <= 12) : !(segundos >= 15 && segundos <= 300)) continue
          if (!r.url) continue
          const crudo = join(WORK, `${id}.orig`)
          const archivo = `${id}.mp3`
          const destino = join(WORK, archivo)
          try {
            if (Date.now() > LIMITE) break
            const res = await fetch(r.url, { redirect: 'follow', signal: AbortSignal.timeout(60_000), headers: { 'user-agent': 'FullCircleClipping-Biblioteca/1.0' } })
            if (!res.ok) continue
            const datos = Buffer.from(await res.arrayBuffer())
            if (datos.length < 2000) continue
            writeFileSync(crudo, datos)
            // MP3 128 kb/s, volumen parejo; la música se corta a 3 min y los efectos a 10 s.
            run('ffmpeg', ['-v', 'error', '-y', '-i', crudo, '-vn', '-t', cat.efecto ? '10' : '180', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-ar', '44100', '-ac', '2', '-b:a', '128k', destino], { timeout: 90_000 })
            if (!existsSync(destino) || statSync(destino).size < 2000) continue
            const dur = Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', destino]).trim()) || segundos
            vistos.add(id)
            agregadas++
            nuevos.push(destino)
            lista.push({
              id, f: archivo, c: cat.id, t: limpio(r.title), a: String(r.creator || '').slice(0, 60),
              d: Math.round(dur * 10) / 10, l: String(r.license).toUpperCase(), s: r.foreign_landing_url || '', at: Date.now(),
            })
            console.log(`+ ${cat.id}: ${r.title} (${Math.round(dur)} s, ${r.license})`)
          } catch (error) {
            console.log(`No se pudo usar «${r.title}»: ${error.message}`)
          }
        }
        await sleep(1500)
      }
    }
    console.log(`${cat.nombre}: ${agregadas} nuevas`)
  }
  // Tope por categoría: salen las más viejas.
  for (const cat of CATEGORIAS) {
    const deCat = lista.filter((x) => x.c === cat.id).sort((a, b) => b.at - a.at)
    for (const viejo of deCat.slice(TOPE)) {
      try { run('gh', ['release', 'delete-asset', RELEASE, viejo.f, '--repo', REPO, '--yes']) } catch {}
      lista = lista.filter((x) => x.id !== viejo.id)
    }
  }
  for (let i = 0; i < nuevos.length; i += 20) {
    run('gh', ['release', 'upload', RELEASE, ...nuevos.slice(i, i + 20), '--repo', REPO, '--clobber'])
  }
  const categorias = CATEGORIAS.map(({ id, nombre, efecto }) => ({ id, nombre, efecto: Boolean(efecto) }))
  writeFileSync(join(WORK, 'musica.json'), JSON.stringify(lista))
  writeFileSync(join(WORK, 'categorias.json'), JSON.stringify(categorias))
  run('gh', ['release', 'upload', RELEASE, join(WORK, 'musica.json'), join(WORK, 'categorias.json'), '--repo', REPO, '--clobber'])
  console.log(`Listo: ${nuevos.length} nuevas, ${lista.length} en total.`)
}

await main()
