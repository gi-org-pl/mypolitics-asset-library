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
  'CC-BY-2.0': {
    name: 'CC BY 2.0',
    url: 'https://creativecommons.org/licenses/by/2.0/',
    attribution: true,
  },
  'CC-BY-3.0': {
    name: 'CC BY 3.0',
    url: 'https://creativecommons.org/licenses/by/3.0/',
    attribution: true,
  },
  'CC-BY-3.0-PL': {
    name: 'CC BY 3.0 PL',
    url: 'https://creativecommons.org/licenses/by/3.0/pl/',
    attribution: true,
  },
  'CC-BY-4.0': {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: true,
  },
  'CC-BY-SA-2.0': {
    name: 'CC BY-SA 2.0',
    url: 'https://creativecommons.org/licenses/by-sa/2.0/',
    attribution: true,
  },
  'CC-BY-SA-2.5-PL': {
    name: 'CC BY-SA 2.5 PL',
    url: 'https://creativecommons.org/licenses/by-sa/2.5/pl/',
    attribution: true,
  },
  'CC-BY-SA-3.0': {
    name: 'CC BY-SA 3.0',
    url: 'https://creativecommons.org/licenses/by-sa/3.0/',
    attribution: true,
  },
  'CC-BY-SA-3.0-PL': {
    name: 'CC BY-SA 3.0 PL',
    url: 'https://creativecommons.org/licenses/by-sa/3.0/pl/',
    attribution: true,
  },
  'CC-BY-SA-4.0': {
    name: 'CC BY-SA 4.0',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    attribution: true,
  },
  official: {
    name: 'Official document, material, sign or symbol, such as a flag or the logo of an institution or a party (art. 4 of the Polish Copyright Act)',
    attribution: false,
    kinds: ['flag', 'organisation', 'other', 'party', 'symbol'],
  },
  'own-work': {
    name: 'Own work of Generacja Innowacja',
    attribution: false,
  },
  'owner-provided': {
    name: 'Provided by Generacja Innowacja for this library; the licence of the original is not verified',
    attribution: false,
  },
  'public-domain': {
    name: 'Public domain',
    attribution: false,
  },
  sejm: {
    name: 'Photo from the Sejm Information System, free to use with the author named',
    url: 'https://www.sejm.gov.pl/sejm10.nsf/page.xsp/copyright',
    attribution: true,
    kinds: ['person'],
  },
} as const satisfies Record<string, Licence>;

export type LicenceId = keyof typeof LICENCES;

export function isLicenceId(value: string): value is LicenceId {
  return Object.hasOwn(LICENCES, value);
}
