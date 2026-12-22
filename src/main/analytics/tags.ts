// Balises de suivi : lecture d'une page du site, et extension WordPress qui pose la balise.
import { crc32 } from 'node:zlib'
import { audienceTagJs, findTags, ga4Ids, type AudienceTag, type FoundTags } from '@shared/audienceTag'

/** Lit une page et, si elle passe par Google Tag Manager, cherche aussi les ID Google Analytics dans le conteneur. */
export async function readPageTags(url: string, fetchFn: typeof fetch, userAgent: string): Promise<FoundTags> {
  const get = async (u: string) => {
    const r = await fetchFn(u, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(30_000) }).catch(() => {
      throw new Error(`${new URL(u).host} est injoignable.`)
    })
    if (!r.ok) throw new Error(`Le site répond par une erreur ${r.status}.`)
    return r.text()
  }
  const found = findTags(await get(url))
  for (const id of found.gtm) {
    const container = await get(`https://www.googletagmanager.com/gtm.js?id=${id}`).catch(() => '')
    found.ga4 = [...new Set([...found.ga4, ...ga4Ids(container)])]
  }
  return found
}

/** Archive .zip minimale (fichiers non compressés), pour l'extension WordPress. */
export function zip(files: { name: string; data: string }[]): Buffer {
  const body: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8')
    const data = Buffer.from(f.data, 'utf8')
    // Champs communs aux deux en-têtes : version, options (UTF-8), sans compression, heure, date (01/01/2026), empreinte, tailles, nom.
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(0x0800, 2)
    common.writeUInt16LE((46 << 9) | (1 << 5) | 1, 8)
    common.writeUInt32LE(crc32(data), 10)
    common.writeUInt32LE(data.length, 14)
    common.writeUInt32LE(data.length, 18)
    common.writeUInt16LE(name.length, 22)
    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, name, data])
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, name]))
    body.push(local)
    offset += local.length
  }
  const dir = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 0, 'latin1')
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...body, dir, end])
}

/** Extension WordPress : pose la balise dans l'en-tête de toutes les pages, sauf pour les personnes qui rédigent le site. */
export function wordpressPlugin(tag: AudienceTag): Buffer {
  const code = audienceTagJs(tag).replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  const php = `<?php
/**
 * Plugin Name: Mesure d'audience (Éditeur de pages)
 * Description: Pose la balise Google Analytics ${tag.measurementId} sur toutes les pages du site.
 * Version: 1.0.0
 * Requires PHP: 7.0
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'wp_head', function () {
	// Les visites des personnes qui rédigent le site ne sont pas comptées.
	if ( is_preview() || current_user_can( 'edit_posts' ) ) {
		return;
	}
	echo '<script data-ed-mesure="${tag.measurementId}">' . "\\n" . '${code}' . "</script>\\n";
}, 1 );
`
  return zip([{ name: 'mesure-audience-editeur/mesure-audience-editeur.php', data: php }])
}
