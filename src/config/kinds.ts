export type KindFormat = 'logo' | 'photo';

export type Shape = 'original' | 'square';

export const SHAPES: readonly Shape[] = ['original', 'square'];

export const DEFAULT_OPTION = 'default';

export type Kind = {
  description: string;
  format: KindFormat;
  shape: Shape;
  removeBackground: boolean;
  requiresBackground: boolean;
};

export const KINDS = {
  flag: {
    description: 'Flag of a country, a region or an international organisation',
    format: 'logo',
    shape: 'original',
    removeBackground: false,
    requiresBackground: false,
  },
  organisation: {
    description:
      'Logo of an institution, a trade union, a medium or another organisation that is not a party',
    format: 'logo',
    shape: 'square',
    removeBackground: false,
    requiresBackground: false,
  },
  other: {
    description: 'Any other picture that more than one quiz or app reuses',
    format: 'logo',
    shape: 'original',
    removeBackground: false,
    requiresBackground: false,
  },
  party: {
    description: 'Logo of a political party or a coalition',
    format: 'logo',
    shape: 'square',
    removeBackground: false,
    requiresBackground: true,
  },
  person: {
    description: 'Photo of a politician or another public person',
    format: 'photo',
    shape: 'square',
    removeBackground: true,
    requiresBackground: false,
  },
  symbol: {
    description:
      'Icon of an idea, a value or a topic, such as a pistol or a tree',
    format: 'logo',
    shape: 'original',
    removeBackground: false,
    requiresBackground: false,
  },
} as const satisfies Record<string, Kind>;

export type KindName = keyof typeof KINDS;

export function isShape(value: string): value is Shape {
  return (SHAPES as readonly string[]).includes(value);
}

export function isKindName(value: string): value is KindName {
  return Object.hasOwn(KINDS, value);
}
