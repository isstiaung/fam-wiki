const NAKSHATRAS = [
  'Ashwini', 'Bharani', 'Krittika', 'Rohini', 'Mrigashira', 'Ardra', 'Punarvasu', 'Pushya',
  'Ashlesha', 'Magha', 'Purva Phalguni', 'Uttara Phalguni', 'Hasta', 'Chitra', 'Swati',
  'Vishakha', 'Anuradha', 'Jyeshtha', 'Mula', 'Purva Ashadha', 'Uttara Ashadha', 'Shravana',
  'Dhanishta', 'Shatabhisha', 'Purva Bhadrapada', 'Uttara Bhadrapada', 'Revati',
]

const RASIS = [
  'Mesha', 'Vrishabha', 'Mithuna', 'Karka', 'Simha', 'Kanya', 'Tula', 'Vrishchika', 'Dhanu',
  'Makara', 'Kumbha', 'Meena',
]

export const optionValue = (label: string) => label.toLowerCase().replace(/\s+/g, '-')

const toOptions = (labels: string[]) => labels.map((label) => ({ label, value: optionValue(label) }))

export const NAKSHATRA_OPTIONS = toOptions(NAKSHATRAS)
export const RASI_OPTIONS = toOptions(RASIS)
