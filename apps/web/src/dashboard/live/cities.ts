/** Main Pakistani cities as [longitude, latitude], for maps and the dashboard globe. */
export const CITIES: Record<string, [number, number]> = {
  karachi: [67.0, 24.86],
  lahore: [74.34, 31.55],
  islamabad: [73.05, 33.68],
  rawalpindi: [73.04, 33.6],
  faisalabad: [73.08, 31.42],
  multan: [71.47, 30.2],
  peshawar: [71.52, 34.0],
  quetta: [66.98, 30.18],
  hyderabad: [68.37, 25.4],
  sialkot: [74.52, 32.49],
  gujranwala: [74.19, 32.16],
  bahawalpur: [71.68, 29.4],
  sukkur: [68.86, 27.7],
  abbottabad: [73.2, 34.15],
  gwadar: [62.32, 25.12],
  mardan: [72.05, 34.2],
  sargodha: [72.67, 32.08],
  larkana: [68.21, 27.56],
  'dera ghazi khan': [70.63, 30.05],
  'dg khan': [70.63, 30.05],
  gilgit: [74.3, 35.92],
  muzaffarabad: [73.47, 34.37],
  sahiwal: [73.1, 30.66],
  'rahim yar khan': [70.3, 28.42],
  jhelum: [73.73, 32.93],
  mirpur: [73.75, 33.15],
  nawabshah: [68.41, 26.24],
  okara: [73.45, 30.81],
  kasur: [74.45, 31.12],
  sheikhupura: [73.98, 31.71],
  gujrat: [74.08, 32.57],
  mingora: [72.36, 34.77],
  swat: [72.36, 34.77],
  chitral: [71.79, 35.85],
  turbat: [63.05, 26.0],
  'mirpur khas': [69.01, 25.53],
  wah: [72.75, 33.8],
  taxila: [72.8, 33.75],
  murree: [73.39, 33.9],
  chakwal: [72.85, 32.93],
  'dera ismail khan': [70.9, 31.83],
  kohat: [71.44, 33.58],
  bannu: [70.6, 32.99],
  khanewal: [71.93, 30.3],
  vehari: [72.35, 30.04],
  jhang: [72.32, 31.27],
};

/** Normalises a city typed by a customer ("Lahore Cantt", "KARACHI") to a known city. */
export function cityLonLat(city: string): [number, number] | null {
  const name = city
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\b(city|cantt|cantonment|district)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return CITIES[name] ?? Object.entries(CITIES).find(([k]) => name.startsWith(k))?.[1] ?? null;
}
