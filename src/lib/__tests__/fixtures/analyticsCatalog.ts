import type { NormalizedPhotoRow } from '../../../workers/photoSchema';
import {
  normalizeCatalogRow,
  type CatalogLookups,
} from '../../../workers/lrcatSql';
import { catalogRow } from '../../../workers/__tests__/catalogRow';

const canon = { cameraRef: 1, lensRef: 1, focalLength: 50, apertureApex: 2, shutterApex: 8 };
const nikon = { cameraRef: 2, lensRef: 2, focalLength: 35, apertureApex: 4, shutterApex: 9 };

type FixturePhoto = [
  id: number,
  captureTime: string | null,
  gear: typeof canon,
  iso: number | null,
  rating: number,
  pick: number,
  masterImage?: number,
  format?: 'VIDEO',
];

const catalogRows: FixturePhoto[] = [
  // Dated photo originals: five in 2022, four in 2023, and two in 2024.
  // January 2022 has two originals with ISO values 100 and 300.
  [1, '2022-01-05T10:00:00', canon, 100, 5, 1],
  [2, '2022-01-20T10:00:00', nikon, 300, 3, 0],
  [3, '2022-03-02T10:00:00', canon, 400, 4, 1],
  [4, '2022-03-08T10:00:00', nikon, 800, 0, -1],
  [5, '2022-10-10T10:00:00', canon, 200, 2, 0],
  [6, '2023-01-12T10:00:00', nikon, 100, 0, 1], // Picked but unrated
  [7, '2023-02-03T10:00:00', canon, 200, 3, 0],
  [8, '2023-02-19T10:00:00', nikon, 600, 4, 1],
  [9, '2023-11-10T10:00:00', canon, null, 0, 0],
  [10, '2024-01-08T10:00:00', canon, 400, 2, 0],
  [11, '2024-06-15T10:00:00', nikon, 800, 1, -1],

  // Two dated virtual photos, one video and its virtual copy, and two undated photos.
  [12, '2022-01-05T10:00:00', canon, 100, 5, 1, 1],
  [13, '2024-06-15T10:00:00', nikon, 800, 1, -1, 11],
  [14, '2022-01-25T10:00:00', canon, 200, 0, 0, undefined, 'VIDEO'],
  [15, '2022-01-25T10:00:00', canon, 200, 0, 0, 14, 'VIDEO'],
  [16, null, nikon, 400, 0, 0, 17],
  [17, null, nikon, 400, 0, 0],
];

export function createAnalyticsCatalog(): NormalizedPhotoRow[] {
  const lookups: CatalogLookups = {
    cameras: new Map([[1, 'Canon EOS R5'], [2, 'NIKON Z 6']]),
    cameraSNs: new Map(),
    lenses: new Map([[1, 'RF50mm F1.8 STM'], [2, 'NIKKOR Z 35mm f/1.8 S']]),
    countries: new Map(),
    isoCountryCodes: new Map(),
    states: new Map(),
    cities: new Map(),
    subLocations: new Map(),
    folders: new Map(),
    rootFolders: new Map(),
    keywordsByImage: new Map([
      [1, ['Travel', 'Landscape']],
      [2, ['Travel']],
      [6, ['Travel']],
      [8, ['Travel']],
    ]),
    collectionsByImage: new Map([
      [1, ['Portfolio']],
      [3, ['Portfolio']],
      [6, ['Portfolio']],
      [10, ['Portfolio']],
    ]),
    faceCountsByImage: new Map([[1, 2], [6, 1], [12, 2]]),
    videoDurationsByImage: new Map([[14, 12], [15, 12]]),
  };

  return catalogRows.map(([id, captureTime, gear, iso, rating, pick, masterImage, format = 'RAW']) => {
    const row = catalogRow({
      id_local: id, captureTime, fileFormat: format, rating, pick, masterImage,
      colorLabels: id === 12 ? 'Red' : null, // Only a virtual copy has this label.
      fileWidth: 6000, fileHeight: 4000,
      cameraModelRef: gear.cameraRef, lensRef: gear.lensRef,
      focalLength: iso === null ? null : gear.focalLength,
      aperture: iso === null ? null : gear.apertureApex,
      shutterSpeed: iso === null ? null : gear.shutterApex,
      isoSpeedRating: iso,
      focalLength35mm: id === 2 ? 55 : null,
    });
    return normalizeCatalogRow(row, lookups, false);
  });
}
