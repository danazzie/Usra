import type { ArtId, PersonId } from '@/data/demo';

export const portraits: Record<PersonId, number> = {
  sara: require('@art/av-sara.webp'),
  omar: require('@art/av-omar.webp'),
  mama: require('@art/av-mama.webp'),
};

export const careArt: Record<ArtId, number> = {
  bag: require('@art/ic-bag.webp'),
  clinic: require('@art/ic-clinic.webp'),
  ear: require('@art/ic-ear.webp'),
  lens: require('@art/ic-lens.webp'),
  letter: require('@art/ic-letter.webp'),
  pills: require('@art/ic-pills.webp'),
  tooth: require('@art/ic-tooth.webp'),
};

export const familyIllustration: number = require('@art/illo-family.webp');
export const clinicIllustration: number = require('@art/illo-clinic.webp');
