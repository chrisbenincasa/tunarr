import { slotIsLinkable as serverSlotIsLinkable } from '@tunarr/types/api';
import { describe, expect, test } from 'vitest';
import type { CommonSlotViewModel } from './CommonSlotModels.ts';
import { slotCanStartOver, slotIsLinkable } from './CommonSlotModels.ts';

const slots: CommonSlotViewModel[] = [
  {
    id: 'a3c1f1de-6d1b-4e8e-9f53-2f0c0b6f7a10',
    type: 'show',
    showId: '9a3c39ff-8789-46c3-b5ae-89892d953cad',
    show: null,
    order: 'next',
    direction: 'asc',
    seasonFilter: [],
    seasonExcludeFilter: [],
  },
  {
    id: 'f0e7c7b2-1b3d-4a51-8c9e-7d2a4b6c8e01',
    type: 'custom-show',
    customShowId: '5d0b8a59-55d6-4a43-9c42-5f3a3c1e2b77',
    customShow: null,
    order: 'next',
    direction: 'asc',
    isMissing: false,
  },
  {
    id: '0c9d5e2a-7b4f-4f1e-a3d6-9e8b7c6d5f40',
    type: 'smart-collection',
    smartCollectionId: 'ca232956-d40d-4187-a8d5-e5f5430a9307',
    smartCollection: null,
    order: 'next',
    direction: 'asc',
    isMissing: false,
  },
  {
    id: '1b7e4c52-3a7c-4c0a-9a53-6f1d2e3c4b5a',
    type: 'filler',
    fillerListId: 'd5625f3b-bc72-4715-846d-f80de1e6327c',
    fillerList: null,
    order: 'shuffle_prefer_short',
    durationWeighting: 'linear',
    decayFactor: 0.5,
    recoveryFactor: 0.05,
    isMissing: false,
  },
  { type: 'flex' },
  { type: 'redirect', channelId: 'd2c4ea40-417a-4c9d-a508-9117615c9515' },
];

describe('slotIsLinkable', () => {
  test.each(slots)('agrees with the scheduler for $type slots', (slot) => {
    expect(slotIsLinkable(slot)).toBe(serverSlotIsLinkable(slot.type));
  });
});

describe('slotCanStartOver', () => {
  test('covers every slot with its own content, including filler', () => {
    expect(slots.filter(slotCanStartOver).map((slot) => slot.type)).toEqual([
      'show',
      'custom-show',
      'smart-collection',
      'filler',
    ]);
  });
});
