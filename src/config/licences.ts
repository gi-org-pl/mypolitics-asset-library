import type { KindName } from './kinds.ts';

export type Licence = {
  name: string;
  url?: string;
  attribution: boolean;
  kinds?: KindName[];
};

export const LICENCES = {
  'CC0-1.0': {
    name: 'CC0 1.0',
    url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: false,
  },
  'CC-BY-3.0': {
    name: 'CC BY 3.0',
    url: 'https://creativecommons.org/licenses/by/3.0/',
    attribution: true,
  },
  'CC-BY-4.0': {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: true,
  },
  'CC-BY-SA-3.0': {
    name: 'CC BY-SA 3.0',
    url: 'https://creativecommons.org/licenses/by-sa/3.0/',
    attribution: true,
  },
  'CC-BY-SA-4.0': {
    name: 'CC BY-SA 4.0',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    attribution: true,
  },
  official: {
    name: 'Official document, material, sign or symbol, not protected by copyright (art. 4 of the Polish Copyright Act)',
    attribution: false,
    kinds: ['flag', 'organisation', 'symbol'],
  },
  'own-work': {
    name: 'Own work of Generacja Innowacja',
    attribution: false,
  },
  'party-logo': {
    name: 'Logo of a party, used only to name the party',
    attribution: false,
    kinds: ['party'],
  },
  'public-domain': {
    name: 'Public domain',
    attribution: false,
  },
} as const satisfies Record<string, Licence>;

export type LicenceId = keyof typeof LICENCES;

export function isLicenceId(value: string): value is LicenceId {
  return Object.hasOwn(LICENCES, value);
}
