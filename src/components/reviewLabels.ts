import type { CameraValue } from '../lib/cameraPreview';
import { reviewCrop, type ReviewRow } from '../lib/cleanupReview';

const brand = {
  tab: 'Brand', label: 'Brand', action: 'Set brand', edit: 'Mapping', result: 'Brand',
};
const rename = {
  label: 'Display name', action: 'Rename', edit: 'Rename', result: 'Displayed',
};

export const reviewLabels = {
  camera: { ...rename, title: 'Cameras', tab: 'Camera', subject: 'Camera', one: 'camera', many: 'cameras' },
  lens: { ...rename, title: 'Lenses', tab: 'Lens', subject: 'Reported lens', one: 'lens group', many: 'lens groups' },
  country: { ...rename, title: 'Countries', tab: 'Country', subject: 'Recorded country', one: 'country', many: 'countries' },
  cameraBrand: { ...brand, title: 'Camera Brands', subject: 'Camera', one: 'camera', many: 'cameras' },
  lensBrand: { ...brand, title: 'Lens Brands', subject: 'Lens and camera', one: 'lens group', many: 'lens groups' },
  cropFactor: {
    tab: 'Factor', title: 'Crop Factors', subject: 'Camera', one: 'camera', many: 'cameras',
    label: 'Crop factor', result: 'Crop factor', action: 'Set crop factor', edit: 'Override',
  },
};

export const reviewReasons = {
  camera: 'Cameras with the same display name have conflicting specifications.',
  cameraBrand: 'These cameras have no known brand.',
  cropFactor: 'These cameras have no known crop factor.',
  lens: 'Review lens identities and missing specifications.',
  lensBrand: 'These pending lens reports have no known brand.',
  country: 'These country names don’t match a region on the map.',
};

export const items = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'item' : 'items'}`;
export const message = (error: unknown) => error instanceof Error ? error.message : String(error);
export const crop = (v: CameraValue) => v.crop === null ? 'Unmatched' : `${reviewCrop(v.crop)}×`;
export const source = { database: 'Sensor DB', override: 'Override', unmatched: '' };

export function lensScope({ lens }: ReviewRow) {
  const choice = lens?.choice;
  const dates = choice && (choice.from || choice.to) && `${choice.from || '…'} – ${choice.to || '…'}`;
  return [lens?.input.cameraRaw, choice?.body, dates].filter(Boolean).join(' · ');
}
