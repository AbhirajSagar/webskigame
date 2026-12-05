const CUSTOM_PRESETS_STORAGE_KEY = 'webski_custom_atmospheres_v1';

export const BRIGHT_DAY_LIGHTING_CONFIG = {
  label: 'Bright Day',
  subtitle: 'Clear azure sky & sunlit clouds',
  badge: 'BRIGHT',
  accent: '#60a5fa',
  thumbnail: '/thumbnails/sereneAzure.jpg',
  skybox: {
    zenithColor: '#1a7be8',
    horizonColor: '#fff4bd',
    groundColor: '#5c91db',
    sunGlowColor: '#fffbe6',
    sunGlowIntensity: 0.6,
    sunGlowSize: 0.24,
    mode: 'equirect',
    path: '/skybox_serene_azure.png',
    solidColor: '#a6d2fb',
    backgroundRotationDeg: 0,
  },
  environment: {
    toneMapping: 'aces',
    toneMappingExposure: 0.98,
    environmentIntensity: 0.92,
    backgroundIntensity: 0.96,
    backgroundBlurriness: 0,
  },
  ambient: {
    enabled: true,
    color: '#9ecbff',
    intensity: 0.38,
  },
  hemisphere: {
    enabled: true,
    skyColor: '#4fa3ff',
    groundColor: '#8db4db',
    intensity: 0.64,
  },
  directional: {
    enabled: true,
    color: '#fff2d6',
    intensity: 2.08,
    azimuthDeg: 90,
    elevationDeg: 26,
    castShadows: true,
  },
  clouds: {
    enabled: true,
    opacity: 0.54,
    altitudeOffset: -35,
    windSpeedX: 3.0,
    windSpeedZ: 1.5,
    sunColor: '#ffffff',
    skyColor: '#f0f7ff',
    shadowColor: '#a6c6f5',
  },
  fog: {
    type: 'linear',
    density: 0.004,
    enabled: true,
    color: '#bedaf7',
    near: 85,
    far: 260,
  },
  snow: {
    sunlitColor: '#fffdf7',
    shadowColor: '#2d68bf',
    creviceColor: '#163569',
    sssColor: '#ffe3a8',
    sssIntensity: 0.68,
    sheenColor: '#f2f9ff',
    sheenIntensity: 0.38,
    distantColor: '#cde2f7',
    snowNormalScale: 4.5,
    snowRoughness: 0.74,
    slopeMin: 0.44,
    slopeMax: 0.76,
    peakScourStart: 155,
    peakScourEnd: 210,
    peakScourIntensity: 0.36,
  },
  lensFlare: {
    enabled: true,
    intensity: 0.45,
    tintColor: '#fff3d1',
  },
  snowfall: {
    enabled: false,
    density: 0.3,
    speed: 5.5,
    size: 0.28,
    opacity: 0.72,
    windX: 1.8,
    windZ: 0.9,
    color: '#ffffff',
  },
  rock: {
    tint: '#f2f7ff',
    roughnessScale: 0.98,
  },
  lake: {
    lakeDeepColor: '#005b8e',
    lakeMidColor: '#1285b8',
    lakeBrightColor: '#29b4de',
    lakeFrostColor: '#b3f2ff',
    lakeRoughness: 0.18,
    lakeMetalness: 0.06,
    lakeFresnel: 0.28,
    lakeSSS: 0.26,
    lakeNormalRipples: 0.025,
  },
};

export const SUNLIT_DAWN_LIGHTING_CONFIG = {
  label: 'Sunlit Dawn',
  subtitle: 'Cerulean sky, apricot clouds & golden snow glow',
  badge: 'DAWN',
  accent: '#fbbf24',
  thumbnail: '/thumbnails/sunlitDawn.jpg',
  skybox: {
    zenithColor: '#1b72b5',
    horizonColor: '#ffe8a3',
    groundColor: '#6ea8e0',
    sunGlowColor: '#fff5d1',
    sunGlowIntensity: 0.65,
    sunGlowSize: 0.24,
    mode: 'equirect',
    path: '/skybox_golden_morning.jpg',
    solidColor: '#c4e0f5',
    backgroundRotationDeg: 0,
  },
  environment: {
    toneMapping: 'aces',
    toneMappingExposure: 0.96,
    environmentIntensity: 0.88,
    backgroundIntensity: 0.96,
    backgroundBlurriness: 0,
  },
  ambient: {
    enabled: true,
    color: '#a8d4f0',
    intensity: 0.34,
  },
  hemisphere: {
    enabled: true,
    skyColor: '#48a4de',
    groundColor: '#8fb4d6',
    intensity: 0.62,
  },
  directional: {
    enabled: true,
    color: '#ffe0ad',
    intensity: 2.18,
    azimuthDeg: 90,
    elevationDeg: 22,
    castShadows: true,
  },
  clouds: {
    enabled: true,
    opacity: 0.46,
    altitudeOffset: -30,
    windSpeedX: 2.6,
    windSpeedZ: 1.3,
    sunColor: '#fff8ed',
    skyColor: '#ffead1',
    shadowColor: '#8eb3db',
  },
  fog: {
    type: 'linear',
    density: 0.004,
    enabled: true,
    color: '#d8e3eb',
    near: 85,
    far: 260,
  },
  snow: {
    sunlitColor: '#fff6e8',
    shadowColor: '#255d9e',
    creviceColor: '#122f5e',
    sssColor: '#ffbc78',
    sssIntensity: 0.76,
    sheenColor: '#fff1db',
    sheenIntensity: 0.42,
    distantColor: '#dce6ed',
    snowNormalScale: 4.6,
    snowRoughness: 0.74,
    slopeMin: 0.44,
    slopeMax: 0.76,
    peakScourStart: 155,
    peakScourEnd: 210,
    peakScourIntensity: 0.36,
  },
  lensFlare: {
    enabled: true,
    intensity: 0.48,
    tintColor: '#ffe0a3',
  },
  snowfall: {
    enabled: false,
    density: 0.3,
    speed: 5.5,
    size: 0.28,
    opacity: 0.72,
    windX: 1.8,
    windZ: 0.9,
    color: '#fff9f0',
  },
  rock: {
    tint: '#f7f2eb',
    roughnessScale: 0.98,
  },
  lake: {
    lakeDeepColor: '#025c75',
    lakeMidColor: '#12859e',
    lakeBrightColor: '#29b8c7',
    lakeFrostColor: '#c2f5ed',
    lakeRoughness: 0.18,
    lakeMetalness: 0.06,
    lakeFresnel: 0.28,
    lakeSSS: 0.26,
    lakeNormalRipples: 0.025,
  },
};

export const TWILIGHT_DUSK_LIGHTING_CONFIG = {
  label: 'Twilight Dusk',
  subtitle: 'Sapphire stars, peach clouds & cool twilight snow',
  badge: 'DUSK',
  accent: '#818cf8',
  thumbnail: '/thumbnails/twilightDusk.jpg',
  skybox: {
    zenithColor: '#1d3b8c',
    horizonColor: '#ffe0c4',
    groundColor: '#6f87cc',
    sunGlowColor: '#ffe8c7',
    sunGlowIntensity: 0.62,
    sunGlowSize: 0.24,
    mode: 'equirect',
    path: '/skybox_twilight_dusk.jpg',
    solidColor: '#a6b8e8',
    backgroundRotationDeg: 0,
  },
  environment: {
    toneMapping: 'aces',
    toneMappingExposure: 0.9,
    environmentIntensity: 0.62,
    backgroundIntensity: 0.72,
    backgroundBlurriness: 0,
  },
  ambient: {
    enabled: true,
    color: '#9c8fe6',
    intensity: 0.23,
  },
  hemisphere: {
    enabled: true,
    skyColor: '#6d6ed6',
    groundColor: '#4e5599',
    intensity: 0.69,
  },
  directional: {
    enabled: false,
    color: '#6a3de6',
    intensity: 1.5,
    azimuthDeg: -44,
    elevationDeg: 16,
    castShadows: true,
  },
  clouds: {
    enabled: true,
    opacity: 0.4,
    altitudeOffset: -28,
    windSpeedX: 2.5,
    windSpeedZ: 1.25,
    sunColor: '#5063c3',
    skyColor: '#9178a1',
    shadowColor: '#4e5399',
  },
  fog: {
    type: 'linear',
    density: 0.004,
    enabled: true,
    color: '#2a3583',
    near: 85,
    far: 255,
  },
  snow: {
    sunlitColor: '#eae8ff',
    shadowColor: '#2c2e59',
    creviceColor: '#343760',
    sssColor: '#ffad9e',
    sssIntensity: 0,
    sheenColor: '#e0dcff',
    sheenIntensity: 0.09,
    distantColor: '#9198cf',
    snowNormalScale: 4.7,
    snowRoughness: 0.74,
    slopeMin: 0.44,
    slopeMax: 0.76,
    peakScourStart: 155,
    peakScourEnd: 210,
    peakScourIntensity: 0.36,
  },
  lensFlare: {
    enabled: true,
    intensity: 0.4,
    tintColor: '#ffcca8',
  },
  snowfall: {
    enabled: false,
    density: 0.3,
    speed: 5,
    size: 0.28,
    opacity: 0.72,
    windX: 1.6,
    windZ: 0.8,
    color: '#eceaff',
  },
  rock: {
    tint: '#dcdaf5',
    roughnessScale: 0.98,
  },
  lake: {
    lakeDeepColor: '#0e2d6e',
    lakeMidColor: '#1f549e',
    lakeBrightColor: '#4888cf',
    lakeFrostColor: '#d1deff',
    lakeRoughness: 0.18,
    lakeMetalness: 0.06,
    lakeFresnel: 0.3,
    lakeSSS: 0.26,
    lakeNormalRipples: 0.025,
  },
  trail: {
    enabled: true,
    width: 0.3,
    carveWidthBoost: 0.14,
    opacity: 0.83,
    depthScale: 1.6,
    aoIntensity: 0.7,
    sunlitTint: '#22058a',
    shadowTint: '#0b0326',
    presetBlend: 0.24,
    fadeStart: 14,
    fadeEnd: 15,
    heightOffset: 0.032,
    leadOffset: -0.95,
    slopeCutoff: 0.28,
  },
  airTrail: {
    enabled: true,
    width: 0.16,
    opacity: 0.83,
    color: '#4b4762',
    coreColor: '#564c61',
    useCompanionColors: false,
    leadOffset: 0,
    heightOffset: 0.02,
    minSpeed: 3,
    minAirTime: 0.03,
    minAltitude: 2.5,
    altFadeRange: 3,
    spreadScale: 1.45,
    fadeStart: 0.2,
    fadeEnd: 1.45,
  },
};

export const LIGHTING_PRESETS = {
  brightDay: BRIGHT_DAY_LIGHTING_CONFIG,
  sunlitDawn: SUNLIT_DAWN_LIGHTING_CONFIG,
  twilightDusk: TWILIGHT_DUSK_LIGHTING_CONFIG,
};

export const DEFAULT_PRESET_ID = 'brightDay';

function readCustomPresetsStorage() {
  try {
    const raw = window.localStorage?.getItem(CUSTOM_PRESETS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeCustomPresetsStorage(presetsObj) {
  try {
    window.localStorage?.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify(presetsObj));
  } catch (err) {
    console.warn('Failed to persist custom presets:', err);
  }
}

export function getCustomLightingPresets() {
  return readCustomPresetsStorage();
}

export function getAllLightingPresets() {
  return {
    ...LIGHTING_PRESETS,
    ...readCustomPresetsStorage(),
  };
}

export function isCustomLightingPreset(presetId) {
  if (!presetId || LIGHTING_PRESETS[presetId]) return false;
  const custom = readCustomPresetsStorage();
  return Boolean(custom[presetId]);
}

export function getLightingPreset(presetId) {
  const all = getAllLightingPresets();
  return all[presetId] || null;
}

export function slugifyPresetId(name) {
  const base = String(name || 'custom')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'custom';
  return `custom_${base}`;
}

export function saveCustomLightingPreset({ id = null, label, subtitle = '', accent = '#38bdf8', thumbnail = '', config }) {
  const custom = readCustomPresetsStorage();
  const cleanLabel = String(label || 'Custom Atmosphere').trim() || 'Custom Atmosphere';

  let resolvedId = id && !LIGHTING_PRESETS[id] ? id : slugifyPresetId(cleanLabel);
  if (!id && custom[resolvedId]) {
    let suffix = 2;
    while (custom[`${resolvedId}_${suffix}`]) suffix++;
    resolvedId = `${resolvedId}_${suffix}`;
  }

  const cleanConfig = JSON.parse(JSON.stringify(config || cloneLightingPreset(DEFAULT_PRESET_ID)));
  custom[resolvedId] = {
    label: cleanLabel,
    subtitle: String(subtitle || '').trim() || 'Custom atmosphere preset',
    badge: 'CUSTOM',
    accent: accent || '#38bdf8',
    thumbnail: thumbnail || custom[resolvedId]?.thumbnail || '',
    isCustom: true,
    ...cleanConfig,
  };

  writeCustomPresetsStorage(custom);
  return { id: resolvedId, preset: custom[resolvedId] };
}

export function deleteCustomLightingPreset(presetId) {
  if (!presetId || LIGHTING_PRESETS[presetId]) return false;
  const custom = readCustomPresetsStorage();
  if (!custom[presetId]) return false;
  delete custom[presetId];
  writeCustomPresetsStorage(custom);
  return true;
}

const DEFAULT_EXTRAS = {
  skybox: {
    zenithColor: '#1d4ed8',
    horizonColor: '#fde68a',
    groundColor: '#334155',
    sunGlowColor: '#fffbeb',
    sunGlowIntensity: 0.55,
    sunGlowSize: 0.22,
  },
  environment: {
    toneMapping: 'aces',
  },
  clouds: {
    opacity: 1.0,
    altitudeOffset: 0,
    windSpeedX: 3.2,
    windSpeedZ: 1.6,
  },
  fog: {
    type: 'linear',
    density: 0.0042,
  },
  lensFlare: {
    enabled: false,
    intensity: 0.55,
    tintColor: '#ffffff',
  },
  snowfall: {
    enabled: false,
    density: 0.65,
    speed: 6.5,
    size: 0.28,
    opacity: 0.72,
    windX: 1.8,
    windZ: 0.9,
    color: '#ffffff',
  },
  rock: {
    tint: '#ffffff',
    roughnessScale: 1.0,
  },
  lake: {
    lakeDeepColor: '#005872',
    lakeMidColor: '#0e7e8b',
    lakeBrightColor: '#12a4c5',
    lakeFrostColor: '#80eec5',
    lakeRoughness: 0.24,
    lakeMetalness: 0.06,
    lakeFresnel: 0.22,
    lakeSSS: 0.22,
    lakeNormalRipples: 0.025,
  },
  trail: {
    enabled: true,
    width: 0.30,
    carveWidthBoost: 0.14,
    opacity: 0.90,
    depthScale: 1.0,
    aoIntensity: 0.72,
    sunlitTint: '#fffdf7',
    shadowTint: '#2d68bf',
    presetBlend: 0.38,
    fadeStart: 10.0,
    fadeEnd: 15.0,
    heightOffset: 0.032,
    leadOffset: -0.95,
    slopeCutoff: 0.28,
  },
  airTrail: {
    enabled: true,
    width: 0.18,
    opacity: 0.72,
    color: '#bae6fd',
    coreColor: '#ffffff',
    useCompanionColors: true,
    leadOffset: 0.0,
    heightOffset: 0.02,
    minSpeed: 3.0,
    minAirTime: 0.03,
    minAltitude: 2.5,
    altFadeRange: 3.0,
    spreadScale: 1.45,
    fadeStart: 0.20,
    fadeEnd: 1.45,
  },
};

export function cloneLightingPreset(presetId = DEFAULT_PRESET_ID) {
  const all = getAllLightingPresets();
  const source = all[presetId] || all[DEFAULT_PRESET_ID] || BRIGHT_DAY_LIGHTING_CONFIG;
  const {
    label: _label,
    subtitle: _subtitle,
    badge: _badge,
    accent: _accent,
    thumbnail: _thumbnail,
    isCustom: _isCustom,
    ...rawConfig
  } = source;
  const config = JSON.parse(JSON.stringify(rawConfig));
  for (const [section, defaults] of Object.entries(DEFAULT_EXTRAS)) {
    config[section] = { ...defaults, ...(config[section] || {}) };
  }
  return config;
}
