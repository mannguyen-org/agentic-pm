export const TONES = ['blue', 'orange', 'red', 'green', 'gray', 'purple'] as const;
export type Tone = (typeof TONES)[number];

/** Cặp nền/chữ của mỗi tone: chữ luôn đi kèm màu, không dùng màu một mình. */
export const TONE_CLASS: Record<Tone, string> = {
  blue: 'bg-tone-blue-bg text-tone-blue-fg',
  orange: 'bg-tone-orange-bg text-tone-orange-fg',
  red: 'bg-tone-red-bg text-tone-red-fg',
  green: 'bg-tone-green-bg text-tone-green-fg',
  gray: 'bg-tone-gray-bg text-tone-gray-fg',
  purple: 'bg-tone-purple-bg text-tone-purple-fg',
};
