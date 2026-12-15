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
  'anim/dragon-02-lime-purple_fly-in.webp': 'e242c06851f24954fd5a7dba2d6c6e815015c080b3e2cc91a7b8a82f912eb93d',
  'anim/dragon-04-aqua-red-orange_fly-in.webp': 'e25baf2cac4f423806a5f2fd1f90f55fcf3b10e979c800930865beaf6e3d7db5',
  'anim/dragon-05-rose-cyan_fly-in.webp': '333e506ffdc2220c3d6b19ab63aa7ef486a63dea7ca80a3354f258634e2a18f6',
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
  'anim/dragon-01-peach-blue_bow.webp': 'd1e8810632439012ff180278108df94f33d9215c43b57571aa0a7f178c16f577',
  'anim/dragon-01-peach-blue_cheer.webp': '50e282aa159bd22be59356e2106e2e00c611aea90a9d3d733a78786de4576bc4',
  'anim/dragon-01-peach-blue_sad.webp': '7f33f281e10cd9fe8506fe61339743f82c266dcbcf33080d70d40469f0aa51c2',
  'anim/dragon-01-peach-blue_surprised.webp': '8dd5a4d78b59ead094bab408b7c9083c6554e11e3a7d3d1e5615a82a18bb9a90',
  'anim/dragon-02-lime-purple_bow.webp': 'e0cde8a6da11b82a6e1f999943529e7efa8dbbbf2e5931a660a288d8cf9b08c7',
  'anim/dragon-02-lime-purple_cheer.webp': '6d35a1ecdadfb93e460b1187f3d9893da4581fff9874055cbc6bd23eb195eaa8',
  'anim/dragon-02-lime-purple_surprised.webp': '3af858598c613167aaea073b3f637722b15e98b746b140ca66bc682529817e64',
  'anim/dragon-02-lime-purple_wave.webp': 'f5409788c5de55b2d436df04503e8a98ed44b1625eadf9a616f2be54278e0771',
  'anim/dragon-04-aqua-red-orange_bow.webp': '8fcbbdc88ebd1c99dead09c3e88991514b7e9035d70477046195c7f08826d71f',
  'anim/dragon-04-aqua-red-orange_cheer.webp': 'f02f5f03bf6ae0be5c26ef5923de293eb0eb08655a2c7ff8b4233e935dc3cb9f',
  'anim/dragon-04-aqua-red-orange_sad.webp': 'e08091e4829c8a247aa773fb8b79da068c4fb3fc2c9abd08c2e32f9fd47e5c27',
  'anim/dragon-04-aqua-red-orange_surprised.webp': '6a54f3158849ad4d91a8d106fcf87beb49f598fb0096a266d149965bf3133694',
  'anim/dragon-04-aqua-red-orange_wave.webp': '2d3be4d055dba3858d84d7e7df0cce32bb6e43eaccf0a226e7625ff83e74c945',
  'anim/dragon-05-rose-cyan_cheer.webp': 'f03dce93b69fcf302f34d3e419173449baa80465152b010c1aaef42f64ca00bc',
  'anim/dragon-05-rose-cyan_sad.webp': '05005b929ac7abce68b4a890b7ccb68810fe5fc05225f39ae16bf53395c02f40',
  'anim/dragon-05-rose-cyan_surprised.webp': '54142546f5a6fb85b5e8138758c995eb06a8a86ccf32f4ca01b99d8b46122f67',
  'anim/dragon-07-butter-periwinkle_bow.webp': 'ce679e778e65bc8ce1f08dd2c8f8400f9b5c8b91b8deed455ca1eb92dac8354b',
  'anim/dragon-07-butter-periwinkle_cheer.webp': '19b0421267bcd451e59f2b69cc73c08b5307428ad11be010f42d6cc26609e4b4',
  'anim/dragon-07-butter-periwinkle_wave.webp': 'f6ec40350fbd02d0604d40a8bf4e11e5ebda5b68d0fbd84956b3421df2932b39',
  'anim/dragon-08-mint-gold_bow.webp': '66418f450716ff22e02e055c3042117a3966e774e8a260409e262d7b5651ba5b',
  'anim/dragon-08-mint-gold_wave.webp': '9ad51fde0dd34d5cba0a56654ade02a6705814efed7b8f75c71609033d634d88',
  'anim/dragon-09-apricot-lime_bow.webp': 'c97c5603a9f7a71c6477764a324951e338d1b557ecb2dc77570b7da3271fdcbf',
  'anim/dragon-09-apricot-lime_stink-puff.webp': '5e082b077b43bb14be05f6540bd40df159a4a38a76a03e1b24ed35c3d63777c5',
  'anim/dragon-09-apricot-lime_wave.webp': '500a8ddbba1afa18113f7882ba3aac91b098fe0081b950cf7ea284fd0a682242',
  'anim/dragon-01-peach-blue_dance.webp': 'fecf2d1722d0f79a98e3d46bc6c7ec485c8165ba29e0187c69c032aab33978e4',
  'anim/dragon-02-lime-purple_dance.webp': '537c719ca4870e1b1a2a3f4c5e4a0a39700907b7ca8a19d27234471cceba0bd5',
  'anim/dragon-04-aqua-red-orange_dance.webp': 'e062f70238602f298928cabceea8a24636aeae05268d7161e3eeddf6ee344e98',
  'anim/dragon-05-rose-cyan_dance.webp': 'f3796ae8b834ac531cb6be16e40d7aaacc76282e725d0be787ec4e835e75bb6f',
  'anim/dragon-06-sky-orange-peach_dance.webp': 'aad3f85e7a8f303e4ed50273702536eca209c84e1126bd764c911f43a8f422be',
  'anim/dragon-07-butter-periwinkle_dance.webp': 'fdc648dd8867d4b69ae0e26886ceaea774a23a1a29c43a63380ec9bef2be577c',
  'anim/dragon-08-mint-gold_dance.webp': '6dea817db4fb5ae424d3c3cb93a62ea733ac6ee77865cf92b59d820d7f2652a1',
  'anim/dragon-09-apricot-lime_dance.webp': 'a973888c4ccc8fb9d1608bad21ce281b5dadda46296ad8d3fac74c3e782e62b4',
  'anim/dragon-03-lavender-green_cheer.webp': '396ae8fb2045f1d270b01a5bd2b99e28bc99060dd954ab4065c4458bcc6db47e',
  'anim/dragon-03-lavender-green_dance.webp': '48c07b4eef1d799f56c47112ea72a2119aca671106fc3a21d0e11a35b0dd01a0',
  'anim/dragon-03-lavender-green_sad.webp': '937433bbdfb669cbd20d606ca60625c6548fa7db62179a47e152efefbf6dbdaa',
  'anim/dragon-03-lavender-green_wave.webp': 'acdc539b9139718e187ce41eef5d98b441988fec68793287628a83946c804fae',
  'anim/dragon-05-rose-cyan_bow.webp': '222bc0ebdac3a6681b4f2f31c032ab6666d2fc568a67ff9828a101a73c17bdbd',
  'anim/dragon-06-sky-orange-peach_cheer.webp': 'ad7bdae3ce9495f6e6eb209465852f4b542034a6e67002142ab2801365fc3fd9',
  'anim/dragon-07-butter-periwinkle_fly-in.webp': '51323eb6660a48b170ff9bdf22e35e2283487448fdf985b73c216332a6968aa5',
  'anim/dragon-08-mint-gold_cheer.webp': '835d22d7522fce24b47e464b78cf5d1a8eb1fa992262806be5125d340686ccc1',
  'anim/dragon-09-apricot-lime_cheer.webp': '9cd4218a8dfeaf07833ae02f4017f7359fd39ab0e153b74c97d5aa382db17a49',
  'anim/dragon-09-apricot-lime_fly-in.webp': '94e5097e563e26460a264f122efb66070209cba318f880f0af286516320f8b50',
  'anim/dragon-01-peach-blue_think.webp': '12ecd0c769b12afbd4b0915b06b84defff09ca0f7fe2e8dcd348736dff10a2ee',
  'anim/dragon-02-lime-purple_think.webp': 'e73330693e211deb69c72e4942c35523025bf0b904cfe0c2f8f7fd03e39796dd',
  'anim/dragon-03-lavender-green_think.webp': 'c3f7aa7e1a729804641c963200e53b212ed566915dfb5d3e5197eb87959f6aff',
  'anim/dragon-04-aqua-red-orange_think.webp': '96693c003c2c4a4b4838fe075e279ca728d86ea548cc9d4f9de2ad11f61bc885',
  'anim/dragon-05-rose-cyan_think.webp': 'd654206ceb077b5da7363d6a4318c7286b168c890da5c93dd763a42d34357226',
  'anim/dragon-06-sky-orange-peach_think.webp': 'dbfb6a8778d90ef38cf299605b6e4ed7cf81ec313b5fe39c8a9113cca7baff6b',
  'anim/dragon-07-butter-periwinkle_think.webp': 'ba56a53fcd96f295f764f0399c87aeebac34e55d1c3315d86711d5a066d71da9',
  'anim/dragon-08-mint-gold_think.webp': '93fd8d6cb179e51e86f27af2b92e599a703e47d325c755034e265e14bc8537ea',
  'anim/dragon-09-apricot-lime_think.webp': 'd7b908964fd7f20871ad5f65be1de7ab8882ca17343e4f0f63187271a5b0e46f',
  'anim/dragon-01-peach-blue_nod.webp': '826d36fa258568aee5b8790efbffd807befad6b55e6943138d36a7a66855906c',
  'anim/dragon-02-lime-purple_nod.webp': '56b38e38ae52681ac551b49c356e4be4a2e1dc1b58fa0168cfbd2c41ff0c47b4',
  'anim/dragon-03-lavender-green_nod.webp': 'a8eebb78fb2eb70100b3df257e9aa03c1370a328c01075020ac79c762d18c3f6',
  'anim/dragon-04-aqua-red-orange_nod.webp': '1a7531e57a4e95b176d018308c302d42727e3cd851d71317d87fe27a55acd86a',
  'anim/dragon-05-rose-cyan_nod.webp': '8b63de2ba91e134ee0ae6f69dcf50c63bfbe35272706cef0f889933591b13467',
  'anim/dragon-06-sky-orange-peach_nod.webp': 'db8ad0cb1b8d3266a7d765b782d46bd676df13855907e76936dab32d95ae469f',
  'anim/dragon-07-butter-periwinkle_nod.webp': '735c2ae0a79cb69b463d7caeeff47a54d4f48711fe36097a3cd5d669315e81cf',
  'anim/dragon-08-mint-gold_nod.webp': '26ea302c1d5b0530f3614f99148654875456b9567dacc85df2340414d51151ad',
  'anim/dragon-09-apricot-lime_nod.webp': 'f3cf46db3b71a994c8f6a8b7c6c587ec652935051d590a22bb21aaca51b7e816',
  'anim/dragon-01-peach-blue_yawn.webp': 'f4bf6a7131293cae78d976fbb56c0819690f121bb00950617a326af98111685d',
  'anim/dragon-02-lime-purple_yawn.webp': '13b6e83d62ac68a465e32a8355ad2c1d443bde1f030b24f51da4cae145dd0dbf',
  'anim/dragon-03-lavender-green_yawn.webp': '357e82b8062f252db2be4dd5fbd245a6162d8eb2d56ea9af3eff9f67cc24395d',
  'anim/dragon-04-aqua-red-orange_yawn.webp': '6a8af27690b900267eb1383459fbefcdbb8bc4fa0fd5a4bfbdf668c37c559909',
  'anim/dragon-05-rose-cyan_yawn.webp': '477040dcafc9898abf3644bdba0f13d80f9b3bfa0094713396cb23f8be9fe3bb',
  'anim/dragon-06-sky-orange-peach_yawn.webp': '22f3a72fb5bbfc375b445020800283c753f4918d89262e3404609d8d11e574d7',
  'anim/dragon-07-butter-periwinkle_yawn.webp': '7daec0e9f198df5fe2e5bab20801857d519d628183030bd5b6ead89d42aa8e21',
  'anim/dragon-08-mint-gold_yawn.webp': 'c34380da272a3207c89be34073a04d234383de2041d6d09c2dab03410d2934db',
  'anim/dragon-09-apricot-lime_yawn.webp': '090ce88272e866b9f41ba1a5a1458a23bf39ad26b2d07ffd6fa9516b035a191c',
  'anim/dragon-01-peach-blue_laugh.webp': 'e7e39e08284bc0866ca3c00cd68596a7bba97b6efb63306f7a9aac48d854a18a',
  'anim/dragon-02-lime-purple_laugh.webp': '50b6566094913e4871ef6b790d6ee51c7850f00b37c4c816ead7a26c7b013d3b',
  'anim/dragon-03-lavender-green_laugh.webp': 'c1aeccefa15590ff17006f742d8f20dc963bd072f01974b26d6298cf7da1f2bc',
  'anim/dragon-04-aqua-red-orange_laugh.webp': '01368e2879cf6354a1b5d6ea21801f9a078c7942994d8806f6a6dc38901eccb6',
  'anim/dragon-05-rose-cyan_laugh.webp': '71ae12ff5ea20ab9963d138b9f9ad7a64bb56d2e3487f0df9d70ee9cce28734a',
  'anim/dragon-06-sky-orange-peach_laugh.webp': 'b8a649706639406a2d57119a351d37a80282976b4f776521969d2538223356fa',
  'anim/dragon-07-butter-periwinkle_laugh.webp': '49abfaaefe1d4e02bc28e9161da2e39b9228dba7c71c215703004eaaa722ed98',
  'anim/dragon-08-mint-gold_laugh.webp': '4647fff5d35d218a2e30427a1b2d168236b5f701dd8e8577b7e91b4d5f26d79e',
  'anim/dragon-09-apricot-lime_laugh.webp': '8bbc5fba0f41d75334edb572e3f9ada65901604bb90701b1a77140d573667cd4',
};
const REST_FILES = 90;
const REST_DIGEST = 'ea436e3f8f291a403aefcee3df8717d5e75944de6c3a5b2832114a6a2c55cd66';

const listing = (): string[] => ['anim', 'dragons'].flatMap((dir) => readdirSync(resolve(ROOT, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => `${dir}/${resolve(e.parentPath, e.name).slice(resolve(ROOT, dir).length + 1)}`)).sort();

describe('the dragon pictures', () => {
  it('the paws-down stills, idles, sleeps, blinks and fly-ins and the library moves, cheers, fly-ins, puffs and dances (all batches so far) are the approved files, to the byte', () => {
    for (const [file, hash] of Object.entries(CHANGED)) expect(sha(file), file).toBe(hash);
  });
  it('every other picture of every dragon is exactly as before', () => {
    const rest = listing().filter((f) => !(f in CHANGED) && f !== 'anim/anim.json');
    expect(rest).toHaveLength(REST_FILES);
    expect(createHash('sha256').update(rest.map((f) => `${f} ${sha(f)}\n`).join('')).digest('hex')).toBe(REST_DIGEST);
  });
});
