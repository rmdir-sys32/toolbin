import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMedia, syndicationToken } from '../api/media.js';

test('token matches react-tweet algorithm shape', () => {
  const token = syndicationToken('1234567890123456789');
  assert.match(token, /^[0-9a-z]+$/);
  assert.equal(
    token,
    ((Number('1234567890123456789') / 1e15) * Math.PI)
      .toString(36)
      .replace(/(0+|\.)/g, ''),
  );
});

test('photo mediaDetails -> pbs.twimg.com link only', () => {
  const media = parseMedia({
    mediaDetails: [{
      type: 'photo',
      media_url_https: 'https://pbs.twimg.com/media/EXAMPLE.jpg',
      original_info: { width: 1200, height: 800 },
      ext_alt_text: 'example',
    }],
  });
  assert.deepEqual(media, [{
    type: 'photo',
    url: 'https://pbs.twimg.com/media/EXAMPLE.jpg',
    width: 1200,
    height: 800,
    alt: 'example',
  }]);
});

test('video picks mp4 variant + poster, ignores HLS and foreign hosts', () => {
  const media = parseMedia({
    mediaDetails: [{
      type: 'video',
      media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/EXAMPLE.jpg',
      video_info: {
        variants: [
          { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/x.m3u8' },
          { content_type: 'video/mp4', bitrate: 800000, url: 'https://video.twimg.com/low.mp4' },
          { content_type: 'video/mp4', bitrate: 2000000, url: 'https://video.twimg.com/mid.mp4' },
          { content_type: 'video/mp4', bitrate: 10000000, url: 'https://video.twimg.com/high.mp4' },
          { content_type: 'video/mp4', bitrate: 1000, url: 'https://evil.example/x.mp4' },
        ],
      },
    }],
  });
  assert.equal(media.length, 1);
  assert.equal(media[0].type, 'video');
  assert.equal(media[0].url, 'https://video.twimg.com/mid.mp4');
  assert.equal(media[0].poster, 'https://pbs.twimg.com/ext_tw_video_thumb/EXAMPLE.jpg');
});

test('quoted tweet media used when post has none; text-only -> empty', () => {
  assert.equal(parseMedia({ mediaDetails: [] }).length, 0);
  assert.equal(parseMedia({}).length, 0);
  assert.equal(parseMedia(null).length, 0);
  const media = parseMedia({
    mediaDetails: [],
    quoted_tweet: {
      mediaDetails: [{
        type: 'photo',
        media_url_https: 'https://pbs.twimg.com/media/QUOTED.jpg',
      }],
    },
  });
  assert.equal(media.length, 1);
  assert.equal(media[0].url, 'https://pbs.twimg.com/media/QUOTED.jpg');
});

test('non-X hosts are rejected', () => {
  const media = parseMedia({
    mediaDetails: [{
      type: 'photo',
      media_url_https: 'https://evil.example/media/EXAMPLE.jpg',
    }],
  });
  assert.equal(media.length, 0);
});
