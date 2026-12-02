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
  'anim/dragon-01-peach-blue_wave.webp': '89faee869510df6e4cfb1c278ea396581f64d00241208d1581cf75a249dd1518',
  'anim/dragon-03-lavender-green_bow.webp': '17a2b59087a9305faea492e852125cd106a4cdf862e473878e4e20978197e1c1',
  'anim/dragon-03-lavender-green_surprised.webp': '2629bd45bfc24ace341f5c76701f7c453cacc84e4d9b2b90056c26355f6ffb83',
  'anim/dragon-05-rose-cyan_stink-puff.webp': 'd76133973e5e260d45ca218d04015d1b460182afd52bf1d9c3265711e4271027',
  'anim/dragon-05-rose-cyan_wave.webp': 'a89aebbf83ee02fd617156bc563c98267395072b4531d3ff7ebb076b6a2c5130',
  'anim/dragon-06-sky-orange-peach_bow.webp': '29c240762475a248b4ca1b7525f977085c73b3b3175413170f144231e0d70a2c',
  'anim/dragon-06-sky-orange-peach_sad.webp': '72190341c698ddb47bc722cd72b620b434db956426130e061d96331f217cba75',
  'anim/dragon-06-sky-orange-peach_surprised.webp': 'ff10ed26c4bd077895a84755296b079074f5fcf0216c455d911a866b16dcad49',
  'anim/dragon-06-sky-orange-peach_wave.webp': '45fc9771b3b565b3e7bc5c952a531a3ad4d9efb9cedaf6e9de8c962feff044ef',
  'anim/dragon-07-butter-periwinkle_sad.webp': '67076d721505a2474d28e34ceb97c0373a5415956467a01c624bcfb9672a8302',
  'anim/dragon-07-butter-periwinkle_surprised.webp': '2031e93feb366088dfe319eaa7247a113ecb9127d190d831b22f0f9e7164d0e4',
  'anim/dragon-08-mint-gold_sad.webp': 'cc27cfd204248a4cebf55f440cb3f6aa6578232ad1f0035c1341a101398f7ad2',
  'anim/dragon-09-apricot-lime_sad.webp': '01d29da6f3f89e387d960adae41ff34151479db4625cfa702e6466a8acb0d2d4',
  'anim/dragon-09-apricot-lime_surprised.webp': '2d4404f795cbd26d192a4cd7e67c802d1598d5d96ca3dcd38cafc7660d195e73',
  'anim/dragon-02-lime-purple_sad.webp': '1e383835466785633b99f7977199d51accc1d15020697b7539f5e061507a406e',
  'anim/dragon-08-mint-gold_surprised.webp': 'f9f4266c243dab7f5722f8e9252db71e703f7c278ae30076a9847ceb97369cda',
};
const REST_FILES = 109;
const REST_DIGEST = '8f74d42f4b55e151d3fbed9008eab48203a9de0612d7519b5d61106abe33dc7f';

const listing = (): string[] => ['anim', 'dragons'].flatMap((dir) => readdirSync(resolve(ROOT, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => `${dir}/${resolve(e.parentPath, e.name).slice(resolve(ROOT, dir).length + 1)}`)).sort();

describe('the dragon pictures', () => {
  it('the paws-down stills, idles, sleeps, blinks and fly-ins and the library moves (two batches) are the approved files, to the byte', () => {
    for (const [file, hash] of Object.entries(CHANGED)) expect(sha(file), file).toBe(hash);
  });
  it('every other picture of every dragon is exactly as before', () => {
    const rest = listing().filter((f) => !(f in CHANGED) && f !== 'anim/anim.json');
    expect(rest).toHaveLength(REST_FILES);
    expect(createHash('sha256').update(rest.map((f) => `${f} ${sha(f)}\n`).join('')).digest('hex')).toBe(REST_DIGEST);
  });
});
