/**
 * Música real para la Plaza Pública (corre en GitHub Actions).
 *  - «mariachi»: canciones de mariachi y música ranchera para el mariachi que recorre la Plaza.
 *  - «musico»: canciones de guitarra para Toño, el músico callejero que cambia de canción con cada propina.
 *
 * Solo usa música con licencia libre: CC0, dominio público o CC BY / CC BY-SA (estas dos piden dar
 * crédito: el programa guarda autor, licencia y enlace de cada canción en plaza.json). Nada «NC» ni «ND».
 * Las busca en Openverse, las pasa a MP3 con volumen parejo y las sube al release «plaza-v1».
 *
 * Variables: GH_TOKEN (lo pone GitHub), POR_GRUPO (canciones por grupo, 12 por defecto), QUITAR (archivos a sacar).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const REPO = process.env.GITHUB_REPOSITORY || 'ClippingViralOficial/clipping-viral-actualizaciones'
const RELEASE = 'plaza-v1'
const POR_GRUPO = Math.max(3, Math.min(30, Number(process.env.POR_GRUPO) || 12))
const QUITAR = String(process.env.QUITAR || '').split(',').map((s) => s.trim()).filter(Boolean)
const WORK = join(process.cwd(), 'trabajo-plaza')
const LICENCIAS = new Set(['cc0', 'pdm', 'by', 'by-sa'])
const LIMITE = Date.now() + 25 * 60_000

const GRUPOS = [
  { id: 'mariachi', q: ['mariachi', 'mariachi band', 'mariachi trumpet', 'jarabe tapatio', 'son jalisciense', 'ranchera', 'huapango', 'mexican folk music', 'son jarocho', 'corrido'] },
  { id: 'musico', q: ['acoustic guitar song', 'spanish guitar', 'flamenco guitar', 'fingerstyle guitar', 'folk guitar song', 'classical guitar', 'bossa nova guitar', 'latin guitar', 'guitar ballad', 'bolero guitar'] },
]
// Grabaciones de ambiente (calles, plazas, pájaros, entrevistas) no son canciones.
const NO_ES_CANCION = /\b(ambien|ambience|street|square|plaza|walking|birds?|rooster|traffic|crowd|interview|talk|speech|bus|market|field recording|sfx|effect|tuning|test|sample|loop\b|one shot|riff \d|chord)/i

const run = (cmd, args, opts = {}) => String(execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], ...opts }) ?? '')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let limite = false

let token = null
async function prepararClave() {
  const id = process.env.OPENVERSE_CLIENT_ID
  const secreto = process.env.OPENVERSE_CLIENT_SECRET
  if (!id || !secreto) return console.log('Openverse: sin clave, modo anónimo.')
  try {
    const res = await fetch('https://api.openverse.org/v1/auth_tokens/token/', {
      method: 'POST', signal: AbortSignal.timeout(30_000),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'FullCircleClipping-Plaza/1.0' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secreto }),
    })
    if (res.ok) token = (await res.json()).access_token || null
    console.log(token ? 'Openverse: usando la clave.' : `Openverse: la clave no funcionó (HTTP ${res.status}), modo anónimo.`)
  } catch (error) {
    console.log('Openverse: sin clave (' + error.message + ').')
  }
}

async function buscar(q, page) {
  const url = new URL('https://api.openverse.org/v1/audio/')
  url.search = new URLSearchParams({ q, license: 'cc0,pdm,by,by-sa', page_size: '20', page: String(page), mature: 'false' }).toString()
  const headers = { 'user-agent': 'FullCircleClipping-Plaza/1.0 (+https://fullcircleclipping.com)' }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers })
  if (res.status === 429) {
    limite = true
    console.log('Openverse pidió esperar (límite): se publica lo que hay.')
    return []
  }
  if (!res.ok) throw new Error(`Openverse respondió ${res.status} al buscar «${q}»`)
  return (await res.json()).results ?? []
}

function bajarLista() {
  mkdirSync(WORK, { recursive: true })
  try {
    run('gh', ['release', 'view', RELEASE, '--repo', REPO])
  } catch {
    run('gh', ['release', 'create', RELEASE, '--repo', REPO, '--title', 'Música de la Plaza', '--notes', 'Canciones de mariachi y de guitarra con licencia libre (CC0, dominio público o CC BY con crédito) para la Plaza Pública.'])
  }
  try {
    run('gh', ['release', 'download', RELEASE, '--repo', REPO, '--pattern', 'plaza.json', '--dir', WORK, '--clobber'])
    return JSON.parse(readFileSync(join(WORK, 'plaza.json'), 'utf8'))
  } catch {
    return { mariachi: [], musico: [] }
  }
}

async function main() {
  await prepararClave()
  const lista = bajarLista()
  for (const g of GRUPOS) lista[g.id] = (lista[g.id] ?? []).filter((x) => !QUITAR.includes(x.f))
  for (const f of QUITAR) try { run('gh', ['release', 'delete-asset', RELEASE, f, '--repo', REPO, '--yes']) } catch {}
  const vistos = new Set(GRUPOS.flatMap((g) => lista[g.id].map((x) => x.f)))
  const nuevos = []
  for (const grupo of GRUPOS) {
    let tiene = lista[grupo.id].length
    for (const tema of grupo.q) {
      if (tiene >= POR_GRUPO || limite || Date.now() > LIMITE) break
      for (let page = 1; page <= 2 && tiene < POR_GRUPO && !limite; page++) {
        let resultados = []
        try {
          resultados = await buscar(tema, page)
        } catch (error) {
          console.log(error.message)
          break
        }
        for (const r of resultados) {
          if (tiene >= POR_GRUPO) break
          const archivo = `pz-${String(r.id).replace(/[^\w]/g, '').slice(0, 12)}.mp3`
          if (vistos.has(archivo) || !r.url) continue
          if (!LICENCIAS.has(String(r.license).toLowerCase())) continue
          const titulo = String(r.title || '')
          if (NO_ES_CANCION.test(titulo) || NO_ES_CANCION.test((r.tags ?? []).map((t) => t.name).join(' '))) continue
          const segundos = (Number(r.duration) || 0) / 1000
          if (!(segundos >= 45 && segundos <= 420)) continue
          const crudo = join(WORK, `${archivo}.orig`)
          const destino = join(WORK, archivo)
          try {
            const res = await fetch(r.url, { redirect: 'follow', signal: AbortSignal.timeout(90_000), headers: { 'user-agent': 'FullCircleClipping-Plaza/1.0' } })
            if (!res.ok) continue
            const datos = Buffer.from(await res.arrayBuffer())
            if (datos.length < 20_000) continue
            writeFileSync(crudo, datos)
            // MP3 a 128 kb/s, volumen parejo, máximo 4 min, con entrada y salida suaves.
            run('ffmpeg', ['-v', 'error', '-y', '-i', crudo, '-vn', '-t', '240', '-af', 'afade=t=in:d=1.5,loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '44100', '-ac', '2', '-b:a', '128k', destino], { timeout: 120_000 })
            if (!existsSync(destino) || statSync(destino).size < 20_000) continue
            const dur = Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', destino]).trim()) || segundos
            vistos.add(archivo)
            nuevos.push(destino)
            tiene++
            lista[grupo.id].push({
              f: archivo, t: titulo.replace(/\.(wav|mp3|flac|ogg|aiff?|m4a)$/i, '').replace(/_+/g, ' ').trim().slice(0, 80) || 'Canción',
              a: String(r.creator || '').slice(0, 60), l: String(r.license).toUpperCase(), s: r.foreign_landing_url || '', d: Math.round(dur),
            })
            console.log(`+ ${grupo.id}: ${titulo} (${Math.round(dur)} s, ${r.license}, ${r.creator})`)
          } catch (error) {
            console.log(`No se pudo usar «${titulo}»: ${error.message}`)
          }
        }
        await sleep(1500)
      }
    }
    console.log(`${grupo.id}: ${tiene} canciones.`)
  }
  const json = join(WORK, 'plaza.json')
  writeFileSync(json, JSON.stringify({ mariachi: lista.mariachi, musico: lista.musico }))
  if (nuevos.length) run('gh', ['release', 'upload', RELEASE, ...nuevos, '--repo', REPO, '--clobber'])
  run('gh', ['release', 'upload', RELEASE, json, '--repo', REPO, '--clobber'])
  console.log(`Listo: ${nuevos.length} canciones nuevas. Mariachi: ${lista.mariachi.length}, músico: ${lista.musico.length}.`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
