// Media-link resolver: metadata only, never media files.
//
// The browser cannot call X's syndication endpoint directly (its CORS
// policy only allows platform.twitter.com), so this same-origin function
// fetches ONLY the post's metadata JSON server-side, extracts the direct
// X CDN media links (pbs.twimg.com / video.twimg.com), and returns those
// links. The visitor's browser then streams images/video straight from X.
// Nothing is downloaded, proxied, or stored here.
//
// This route is behind the same Basic Auth middleware as everything else.

const FEATURES =
  'tfw_timeline_list:;tfw_follower_count_sunset:true;' +
  'tfw_tweet_edit_backend:on;tfw_refsrc_session:on;' +
  'tfw_fosnr_soft_interventions_enabled:on;' +
  'tfw_show_birdwatch_pivots_enabled:on;' +
  'tfw_show_business_verified_badge:on;' +
  'tfw_duplicate_scribes_to_settings:on;' +
  'tfw_use_profile_image_shape_enabled:on;' +
  'tfw_show_blue_verified_badge:on;tfw_legacy_timeline_sunset:true;' +
  'tfw_show_gov_verified_badge:on;tfw_show_business_affiliate_badge:on;' +
  'tfw_tweet_edit_frontend:on';

export function syndicationToken(id) {
  return ((Number(id) / 1e15) * Math.PI)
    .toString(36)
    .replace(/(0+|\.)/g, '');
}

function safeMediaUrl(value, hosts) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return null;
    if (!hosts.includes(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

// Extract direct media links from syndication metadata. Pure function,
// unit-tested with mocked metadata. Returns [{type,url,poster?,width?,height?,alt?}].
export function parseMedia(metadata) {
  const out = [];
  const seen = new Set();
  const collect = (details) => {
    if (!Array.isArray(details)) return;
    for (const item of details) {
      if (!item || typeof item !== 'object') continue;
      const poster = safeMediaUrl(item.media_url_https, ['pbs.twimg.com']);
      const size = item.original_info || {};
      const base = {
        width: Number(size.width) || undefined,
        height: Number(size.height) || undefined,
        alt: typeof item.ext_alt_text === 'string' ? item.ext_alt_text : undefined,
      };
      if (item.type === 'photo' && poster) {
        if (!seen.has(poster)) {
          seen.add(poster);
          out.push({ type: 'photo', url: poster, ...base });
        }
      } else if (item.type === 'video' || item.type === 'animated_gif') {
        const variants = (item.video_info && item.video_info.variants) || [];
        const mp4 = variants
          .filter((v) => v && v.content_type === 'video/mp4' && v.url)
          .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
        // Prefer the highest variant at or below ~2.5 Mbps for fast start;
        // fall back to the best available.
        const pick =
          mp4.find((v) => (v.bitrate || 0) <= 2500000) || mp4[mp4.length - 1];
        const url = pick && safeMediaUrl(pick.url, ['video.twimg.com']);
        if (url && !seen.has(url)) {
          seen.add(url);
          out.push({
            type: item.type === 'animated_gif' ? 'gif' : 'video',
            url,
            poster: poster || undefined,
            ...base,
          });
        } else if (poster && !seen.has(poster)) {
          seen.add(poster);
          out.push({ type: 'photo', url: poster, ...base });
        }
      }
    }
  };
  if (metadata && typeof metadata === 'object') {
    collect(metadata.mediaDetails);
    if (out.length === 0 && metadata.quoted_tweet) {
      collect(metadata.quoted_tweet.mediaDetails);
    }
    // Some payloads use photos[] / video{} instead of mediaDetails.
    if (out.length === 0 && Array.isArray(metadata.photos)) {
      for (const photo of metadata.photos) {
        const url = safeMediaUrl(photo && photo.url, ['pbs.twimg.com']);
        if (url && !seen.has(url)) {
          seen.add(url);
          out.push({ type: 'photo', url, width: photo.width, height: photo.height });
        }
      }
    }
    if (out.length === 0 && metadata.video && Array.isArray(metadata.video.variants)) {
      collect([{
        type: 'video',
        media_url_https: metadata.video.poster,
        video_info: { variants: metadata.video.variants },
      }]);
    }
  }
  return out;
}

export default async function handler(request, response) {
  const id = String((request.query && request.query.id) || '');
  response.setHeader('Cache-Control', 'private, no-store');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
  if (!/^\d{5,25}$/.test(id)) {
    return response.status(400).json({ error: 'invalid id' });
  }
  const url =
    'https://cdn.syndication.twimg.com/tweet-result' +
    `?id=${id}&lang=en&features=${encodeURIComponent(FEATURES)}` +
    `&token=${syndicationToken(id)}`;
  try {
    const upstream = await fetch(url, {
      headers: {
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
          'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!upstream.ok) {
      // Deleted/protected/rate-limited: client falls back to X embed/text.
      return response.status(200).json({ id, media: [], upstream: upstream.status });
    }
    const metadata = await upstream.json();
    return response.status(200).json({ id, media: parseMedia(metadata) });
  } catch {
    return response.status(200).json({ id, media: [], upstream: 'unreachable' });
  }
}
