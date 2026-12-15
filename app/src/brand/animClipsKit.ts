// The clip tables of the dragon art (library moves, cheers, dances, fly-ins) that animMath.test.ts and animClips.test.ts both check.

// The library moves (batches 1 to 12; the dances are batch 6; think is batch 9, nod batch 10, yawn batch 11, laugh batch 12): every dragon has each one. Frame counts are 12 except where noted.
export const ALL_NINE = ['01', '02', '03', '04', '05', '06', '07', '08', '09'];
export const LIBRARY_MOVES: Record<string, string[]> = { wave: ALL_NINE, sad: ALL_NINE, surprised: ALL_NINE, bow: ALL_NINE, think: ALL_NINE, nod: ALL_NINE, yawn: ALL_NINE, laugh: ALL_NINE };
export const OTHER_FRAMES: Record<string, number> = { '06 bow': 14, '07 bow': 14, '07 wave': 13, '03 sad': 14 };
export const DANCES: Record<string, number> = { '01': 11, '02': 12, '03': 12, '04': 12, '05': 12, '06': 12, '07': 12, '08': 12, '09': 12 };
// The cheers, all in the 256 cell at 14 a second, two passes in one loop: the paws-down set has 13 frames (dragon 05: 12), the others 12 (batch 8).
export const CHEERS: Record<string, number> = { '01': 13, '02': 13, '03': 12, '04': 13, '05': 12, '06': 12, '07': 13, '08': 12, '09': 12 };
// The fly-ins that are not the old 17 frames with the impact on frame 12: [frames, impact frame] (batch 8).
export const FLY_INS: Record<string, [number, number]> = { '02': [22, 13], '05': [25, 15], '07': [20, 14], '09': [24, 19] };
