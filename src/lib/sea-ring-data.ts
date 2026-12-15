export const CF_BASE = 'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/';
export const R2_BASE = 'https://pub-86dc5b5484314368ac5436a674b0d919.r2.dev/';

export function proxyImage(url: string, width: number): string {
  return `https://images.higgs.ai/?default=1&output=webp&url=${encodeURIComponent(url)}&w=${width}&q=85`;
}

export const SEA_STILL_URL = proxyImage(
  `${CF_BASE}hf_20261111_224417_17e8d78c-9384-4a50-93b4-92510f1957db.png`,
  2048,
);

export const SEA_VIDEO_URL = `${CF_BASE}hf_20261111_232613_bf108dd9-dc98-4729-9163-748475f20b61.mp4`;

export type SeaWorldKey = 'build' | 'brand' | 'learn';
export type ChoiceWorldKey = SeaWorldKey | 'ai';

export interface WorldMeta {
  key: ChoiceWorldKey;
  label: string;
  color: string;
  onColor: string;
  blurb: string;
  previewSiteIndex?: number;
  targetPath: string;
}

export const WORLD_META: Record<ChoiceWorldKey, WorldMeta> = {
  build: {
    key: 'build',
    label: 'WEBSITES & APPS',
    color: '#3AA8D0',
    onColor: '#04121A',
    blurb: 'High-performance websites and full-stack applications engineered to convert and scale.',
    previewSiteIndex: 1, // Video Studio
    targetPath: '/services/website-development',
  },
  brand: {
    key: 'brand',
    label: 'SOFTWARE & MODS',
    color: '#EEF4F6',
    onColor: '#0A0E11',
    blurb: 'Custom software, automation engines, game mods, and plugins built to exact specification.',
    previewSiteIndex: 0, // Look Circle
    targetPath: '/services/software-development',
  },
  learn: {
    key: 'learn',
    label: 'VIDEO & DESIGN',
    color: '#9ED8E4',
    onColor: '#0E2A3B',
    blurb: 'Paced commercial video post-production and bespoke visual brand identities.',
    previewSiteIndex: 8, // Sphere Gallery
    targetPath: '/services/video-editing',
  },
  ai: {
    key: 'ai',
    label: 'DIRECT CONSULTATION',
    color: '#9ED8E4',
    onColor: '#0A0E11',
    blurb: 'Custom-scoped through direct senior dialogue with zero generic packages. Response within 24h.',
    targetPath: '/project',
  },
};

export interface RingSite {
  index: number;
  num: string;
  title: string;
  slug: string;
  videoUrl: string;
  posterUrl: string;
  ratio: number;
  width: number;
  world: SeaWorldKey;
  serviceSlug: string;
  disciplineLabel: string;
}

const RAW_RING_SITES: Array<{
  title: string;
  slug: string;
  videoPath: string;
  posterId: string;
  w: number;
  h: number;
  world: SeaWorldKey;
  serviceSlug: string;
  disciplineLabel: string;
}> = [
  {
    title: 'Look Circle',
    slug: 'look-circle',
    videoPath: 'aaaf/look-circle-hero.mp4',
    posterId: 'hf_20261111_034848_928e6733-ce60-48f4-9a65-14dc76a1d74b',
    w: 1600,
    h: 900,
    world: 'brand',
    serviceSlug: 'software-development',
    disciplineLabel: 'SOFTWARE',
  },
  {
    title: 'Video Studio',
    slug: 'video-studio',
    videoPath: 'aaaf/kolibrie-landing.mp4',
    posterId: 'hf_20261110_232427_5e9a291a-5c3e-4f0e-9506-06fedc0020f4',
    w: 1440,
    h: 810,
    world: 'build',
    serviceSlug: 'website-development',
    disciplineLabel: 'WEBSITES',
  },
  {
    title: 'Balloon Drop',
    slug: 'balloon-drop',
    videoPath: 'aaaf/balloon-drop-hero-edge.mp4',
    posterId: 'hf_20261109_030427_0961b20a-ba6b-4094-8ea2-de5916dfa0b3',
    w: 1600,
    h: 900,
    world: 'brand',
    serviceSlug: 'game-mods',
    disciplineLabel: 'GAME MODS',
  },
  {
    title: 'Fox Couture',
    slug: 'fox-couture',
    videoPath: 'aaaf/fox-couture-hero.mp4',
    posterId: 'hf_20261107_154307_13b28214-7ca8-4b2a-b8aa-a2f84e7cfcec',
    w: 1440,
    h: 900,
    world: 'brand',
    serviceSlug: 'graphic-design',
    disciplineLabel: 'DESIGN',
  },
  {
    title: 'Laptop Portfolio',
    slug: 'laptop-portfolio',
    videoPath: 'aaaf/laptop-portfolio.mp4',
    posterId: 'hf_20261111_030305_aa366bc0-85e3-4f61-82c1-cbf8ae8217a3',
    w: 1440,
    h: 810,
    world: 'build',
    serviceSlug: 'website-development',
    disciplineLabel: 'WEBSITES',
  },
  {
    title: 'Ink Portfolio',
    slug: 'ink-portfolio',
    videoPath: 'aaaf/ink-portfolio.mp4',
    posterId: 'hf_20261111_001348_8bc89068-e31a-4ccf-a6cb-893ff11c134f',
    w: 1440,
    h: 810,
    world: 'build',
    serviceSlug: 'application-development',
    disciplineLabel: 'APPLICATIONS',
  },
  {
    title: 'Clothing Rail',
    slug: 'clothing-rail',
    videoPath: 'aaaf/clothing-rail-hero.mp4',
    posterId: 'hf_20261108_064619_5aab2bf3-3e14-41b3-9421-250f3c9eac47',
    w: 1500,
    h: 1000,
    world: 'brand',
    serviceSlug: 'custom-demand',
    disciplineLabel: 'CUSTOM DEMAND',
  },
  {
    title: 'Spin Product',
    slug: 'spin-product',
    videoPath: 'aaaf/spin-product-hero.mp4',
    posterId: 'hf_20261107_113531_66f5b631-47f4-45da-8094-29dc04544d61',
    w: 1500,
    h: 1000,
    world: 'brand',
    serviceSlug: 'software-development',
    disciplineLabel: 'SOFTWARE',
  },
  {
    title: 'Sphere Gallery',
    slug: 'sphere-gallery',
    videoPath: 'aaaf/sphere-gallery.mp4',
    posterId: 'hf_20261111_011719_6594eb98-1eff-4903-9888-f4617764070d',
    w: 1440,
    h: 810,
    world: 'learn',
    serviceSlug: 'video-editing',
    disciplineLabel: 'VIDEO',
  },
  {
    title: 'Video Editor',
    slug: 'video-editor',
    videoPath: 'aaaf/glaze-motion.mp4',
    posterId: 'hf_20261110_223913_74dc89fd-5948-4da9-8749-3bcd3f40fd8d',
    w: 1440,
    h: 810,
    world: 'build',
    serviceSlug: 'application-development',
    disciplineLabel: 'APPLICATIONS',
  },
  {
    title: 'Card Story',
    slug: 'card-story',
    videoPath: 'aaaf/kinestra-card-story-v2.mp4',
    posterId: 'hf_20261108_020030_b8d50a01-c927-44a4-ad51-ab48c283c9d5',
    w: 1440,
    h: 900,
    world: 'learn',
    serviceSlug: 'graphic-design',
    disciplineLabel: 'DESIGN',
  },
  {
    title: 'Year Recap',
    slug: 'year-recap',
    videoPath: 'aaaf/halftone-recap.mp4',
    posterId: 'hf_20261107_001441_a517a376-cfaa-415e-95d8-ea8b61c1727c',
    w: 1440,
    h: 900,
    world: 'learn',
    serviceSlug: 'video-editing',
    disciplineLabel: 'VIDEO',
  },
  {
    title: 'Future Fashion',
    slug: 'future-fashion',
    videoPath: 'aaaf/orbe-future-mode.mp4',
    posterId: 'hf_20261106_084953_1d74b316-6fa3-4558-a532-462e7ae8d559',
    w: 1440,
    h: 900,
    world: 'brand',
    serviceSlug: 'game-mods',
    disciplineLabel: 'GAME MODS',
  },
  {
    title: 'VHS Archive',
    slug: 'vhs-archive',
    videoPath: 'aaaf/vhs-arc-hero.mp4',
    posterId: 'hf_20261105_045553_51e4ba42-a8a4-4702-ad5f-18c0e2a5ba85',
    w: 1600,
    h: 900,
    world: 'learn',
    serviceSlug: 'video-editing',
    disciplineLabel: 'VIDEO',
  },
  {
    title: 'Moss Island',
    slug: 'moss-island',
    videoPath: 'aaaf/mossline-hero.mp4',
    posterId: 'hf_20261106_032528_99eb9a00-a553-40b6-8b97-017e918971c6',
    w: 1600,
    h: 900,
    world: 'build',
    serviceSlug: 'website-development',
    disciplineLabel: 'WEBSITES',
  },
  {
    title: 'Outfit Carousel',
    slug: 'outfit-carousel',
    videoPath: 'aaaf/try-the-look-hero.mp4',
    posterId: 'hf_20261105_051536_4f458170-47a1-440e-a08c-8ed434394ce8',
    w: 1600,
    h: 900,
    world: 'brand',
    serviceSlug: 'custom-demand',
    disciplineLabel: 'CUSTOM DEMAND',
  },
];

export const RING_SITES: RingSite[] = RAW_RING_SITES.map((item, idx) => {
  const ratio = item.w / item.h;
  return {
    index: idx,
    num: String(idx + 1).padStart(2, '0'),
    title: item.title,
    slug: item.slug,
    videoUrl: `${R2_BASE}${item.videoPath}`,
    posterUrl: proxyImage(`${CF_BASE}${item.posterId}.png`, 720),
    ratio,
    width: Math.round(160 * ratio),
    world: item.world,
    serviceSlug: item.serviceSlug,
    disciplineLabel: item.disciplineLabel,
  };
});

export type PetalDef = [number, number, number, number, number]; // [left%, top%, widthPx, durS, delayS]

export const BACK_PETALS: PetalDef[] = [
  [4, 14, 9, 29, 0],
  [14, 4, 7, 34, -12],
  [24, 26, 8, 31, -21],
  [36, 10, 6, 37, -5],
  [46, 30, 9, 27, -16],
  [56, 6, 7, 33, -27],
  [66, 20, 8, 30, -9],
  [76, 2, 6, 36, -24],
  [86, 24, 9, 28, -3],
  [94, 12, 7, 35, -18],
  [30, 44, 6, 39, -31],
  [60, 40, 7, 32, -13],
];

export const FRONT_PETALS: PetalDef[] = [
  [10, 50, 14, 23, -6],
  [40, 62, 12, 26, -19],
  [70, 56, 16, 21, -11],
  [88, 46, 13, 24, -2],
  [52, 70, 11, 28, -23],
];

export const FRONT_PETAL_COLORS = ['#D6EEF3', '#FFFFFF', '#FFFFFF', '#D6EEF3', '#D6EEF3'];

export type MoteDef = [number, number, number, number, number]; // [left%, top%, sizePx, durS, delayS]

export const SEA_MOTES: MoteDef[] = [
  [8, 62, 10, 14, -2],
  [18, 40, 6, 18, -9],
  [27, 70, 14, 16, -5],
  [36, 52, 8, 20, -13],
  [44, 30, 5, 17, -3],
  [53, 66, 12, 15, -11],
  [61, 44, 7, 19, -7],
  [69, 74, 16, 14, -1],
  [77, 36, 6, 21, -15],
  [85, 58, 11, 16, -8],
  [92, 46, 7, 18, -4],
  [13, 82, 9, 22, -17],
  [48, 84, 13, 17, -6],
  [72, 22, 5, 23, -19],
];
