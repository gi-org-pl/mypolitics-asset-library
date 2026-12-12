export type KindFormat = 'logo' | 'photo';

export type Kind = {
  description: string;
  format: KindFormat;
};

export const KINDS = {
  flag: {
    description: 'Flag of a country, a region or an international organisation',
    format: 'logo',
  },
  organisation: {
    description:
      'Logo of an institution, a trade union, a medium or another organisation that is not a party',
    format: 'logo',
  },
  other: {
    description: 'Any other picture that more than one quiz or app reuses',
    format: 'logo',
  },
  party: {
    description: 'Logo of a political party or a coalition',
    format: 'logo',
  },
  person: {
    description: 'Photo of a politician or another public person',
    format: 'photo',
  },
  symbol: {
    description:
      'Icon of an idea, a value or a topic, such as a pistol or a tree',
    format: 'logo',
  },
} as const satisfies Record<string, Kind>;

export type KindName = keyof typeof KINDS;

export function isKindName(value: string): value is KindName {
  return Object.hasOwn(KINDS, value);
}
