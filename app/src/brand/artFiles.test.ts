import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every picture of the dragons, by content. The paws-down stills and sheets of dragons 01, 02, 04 and 05 are pinned file
// by file; every other file under art/anim and art/dragons is covered by one digest, so no other dragon or clip can
// change without this test saying so. (anim.json is covered by the fingerprint in animMath.test.ts.)
const ROOT = resolve(process.cwd(), 'app/static/art');
const sha = (file: string): string => createHash('sha256').update(readFileSync(resolve(ROOT, file))).digest('hex');

/** The files that changed with the paws-down stills, idles, sleeps, blinks and fly-ins, and the hash of each. */
const CHANGED: Record<string, string> = {
  'dragons/dragon-01-peach-blue.webp': '1876e0870330611887fe8a426c9a7e00c8597db272e72078cc78b84cafc263e7',
  'dragons/dragon-02-lime-purple.webp': '273e7a222e360d9e1dd47a1efffa74118dec60e4afb585544bbd90d559f42e7a',
  'dragons/dragon-04-aqua-red-orange.webp': '31c6be49a2463681e7ade79f1a0703144d54322aae2615ae2199014468e83ab8',
  'dragons/dragon-05-rose-cyan.webp': '4a4bf66c37a89d6bb1a4927cb914b22e8eddfb34c97cf988092556f1e2725cab',
  'anim/dragon-01-peach-blue_blink.webp': 'cc6864f058d642a9621f59a1ebc1b6e4d430d4fb6c1b8804d03737e7cfff4899',
  'anim/dragon-02-lime-purple_blink.webp': 'cb337a5e164860aa1cb06768b768f6dfc605a5b6f5c8be66dc472a0026123f1e',
  'anim/dragon-04-aqua-red-orange_blink.webp': 'f8ae49c3c2f5a3896f0148652063258bef2d8dc1f2ab29f118fa8e64f007e54f',
  'anim/dragon-05-rose-cyan_blink.webp': '240258ab90bbe7fc75d7cf30d058af86dfb06a944166c5f6190fc55c68992b86',
  'anim/dragon-01-peach-blue_fly-in.webp': '8b52097fb89433a85b6b262027e6c4ae3e9fe6254804998ff6da1b25fa33ab1d',
  'anim/dragon-02-lime-purple_fly-in.webp': '62aec1011c501d4624ca69956923c4ce51e8f1742c59a55a072b07fe60148e9d',
  'anim/dragon-04-aqua-red-orange_fly-in.webp': 'e25baf2cac4f423806a5f2fd1f90f55fcf3b10e979c800930865beaf6e3d7db5',
  'anim/dragon-05-rose-cyan_fly-in.webp': '7be41a105cc5aa395d2bd361ebf83138b1fc02468531e87a5044acc0f54fe40c',
  'anim/dragon-01-peach-blue_idle.webp': '9dd138f3ddd3665adf494ad74dded8c69d49563b2944bf33b556834981322127',
  'anim/dragon-01-peach-blue_sleep.webp': '15fe119c2134e123d9535f4b5f01f923df9cf4c8bc783c12bafdd84d823f0772',
  'anim/dragon-02-lime-purple_idle.webp': 'c52b39b51bf5293abee8310a74dcc04e16833bda20c30f762192aa477639a287',
  'anim/dragon-02-lime-purple_sleep.webp': '3ce8dd0411bbcd91020224c55c7d0a66e54af0a92b22633bd844addad4aada56',
  'anim/dragon-04-aqua-red-orange_idle.webp': 'a9b8f5b7ac3aa826343322d29e2bbef25c993f7f2743040ed2e779d1c2aee5fb',
  'anim/dragon-04-aqua-red-orange_sleep.webp': 'c4039690c2246ed4cbd8eb6eca34c3bf8d2ace73e67515fa32dd6341f24f0e80',
  'anim/dragon-05-rose-cyan_idle.webp': 'bebd170ca16371ec5b9a6ade3bcb50a62e582c8fb9fc866a29234f5635304ca9',
  'anim/dragon-05-rose-cyan_sleep.webp': '80a769f75eb965e2576c70ee63153c83b4bd2c71dfda218f58328cd7a13e5855',
};
const REST_FILES = 112;
const REST_DIGEST = '422400aa2a7455635d1dc3e9ef76b63791e80f0b611102e2455ed9e5450fefaf';

const listing = (): string[] => ['anim', 'dragons'].flatMap((dir) => readdirSync(resolve(ROOT, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => `${dir}/${resolve(e.parentPath, e.name).slice(resolve(ROOT, dir).length + 1)}`)).sort();

describe('the dragon pictures', () => {
  it('the paws-down stills, idles, sleeps, blinks and fly-ins are the approved files, to the byte', () => {
    for (const [file, hash] of Object.entries(CHANGED)) expect(sha(file), file).toBe(hash);
  });
  it('every other picture of every dragon is exactly as before', () => {
    const rest = listing().filter((f) => !(f in CHANGED) && f !== 'anim/anim.json');
    expect(rest).toHaveLength(REST_FILES);
    expect(createHash('sha256').update(rest.map((f) => `${f} ${sha(f)}\n`).join('')).digest('hex')).toBe(REST_DIGEST);
  });
});
