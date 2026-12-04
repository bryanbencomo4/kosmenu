import { describe, expect, it } from 'vitest';

import {
  planRegroupMoves,
  regroupWithModel,
  validateRegroup,
  type RegroupCategory,
} from '../app/api/asistente-negocio/onboarding/_lib/menu-regroup';

const cats: RegroupCategory[] = [
  { id: 'A', nombre: 'Roll clásico', orden: 1, dishes: [{ id: 'a1', nombre: 'Roll clásico', descripcion: 'Un roll clásico' }] },
  { id: 'B', nombre: 'Cinnamon Rolls', orden: 2, dishes: [{ id: 'b1', nombre: 'Box 4 roles', descripcion: 'Four rolls box' }] },
  { id: 'C', nombre: 'Postres', orden: 3, dishes: [{ id: 'c1', nombre: 'Bites', descripcion: '' }] },
  { id: 'D', nombre: 'Box Qrolls', orden: 4, dishes: [{ id: 'd1', nombre: 'Box Qrolls', descripcion: 'Three Qrolls with toppings' }] },
];

describe('menu regroup: the model understands, code validates', () => {
  it('keeps every category in exactly one group and drops unknown ids', () => {
    const plan = validateRegroup(
      { groups: [{ name: 'Boxes', categoryIds: ['B', 'C', 'ZZZ', 'B'] }, { name: 'Boxes', categoryIds: ['C'] }] },
      cats,
    )!;
    expect(plan.groups[0]).toEqual({ name: 'Boxes', categoryIds: ['B', 'C'] });
    const all = plan.groups.flatMap((g) => g.categoryIds).sort();
    expect(all).toEqual(['A', 'B', 'C', 'D']); // forgotten ones stay alone
  });

  it('rejects broken output and unsafe names / descriptions', () => {
    expect(validateRegroup(null, cats)).toBeNull();
    expect(validateRegroup({ groups: 'x' }, cats)).toBeNull();
    const plan = validateRegroup(
      {
        groups: [{ name: '<script>', categoryIds: ['B', 'C'] }, { name: 'Boxes', categoryIds: ['D'] }],
        descriptions: [
          { productId: 'b1', descripcion: 'Caja de cuatro rolls' },
          { productId: 'nope', descripcion: 'Descripción inventada' },
          { productId: 'd1', descripcion: 'ver https://malo.example' },
        ],
      },
      cats,
    )!;
    expect(plan.groups.find((g) => g.name === '<script>')).toBeUndefined();
    expect(plan.descriptions).toEqual([{ productId: 'b1', descripcion: 'Caja de cuatro rolls' }]);
  });

  it('merges into one category: nothing is lost and the empty ones go', () => {
    const plan = validateRegroup({ groups: [{ name: 'Boxes', categoryIds: ['B', 'C', 'D'] }] }, cats)!;
    const m = planRegroupMoves(cats, plan);
    expect(m.keep).toEqual([{ categoryId: 'B', rename: 'Boxes', orden: 2 }]);
    expect(m.moves.flatMap((x) => x.productIds).sort()).toEqual(['c1', 'd1']);
    expect(m.moves.every((x) => x.toCategoryId === 'B')).toBe(true);
    expect(m.deleteCategoryIds.sort()).toEqual(['C', 'D']);
  });

  it('does not duplicate a name the shop already has, and leaves lone categories alone', () => {
    const plan = validateRegroup({ groups: [{ name: 'boxes', categoryIds: ['B', 'D'] }] }, cats)!;
    const m = planRegroupMoves(cats, plan, [{ id: 'OWN', nombre: 'Boxes', orden: 0 }]);
    expect(m.moves.every((x) => x.toCategoryId === 'OWN')).toBe(true);
    expect(m.keep[0]!.rename).toBeNull();
    expect(m.deleteCategoryIds.sort()).toEqual(['B', 'D']);
    expect(planRegroupMoves(cats, validateRegroup({ groups: [] }, cats)!).deleteCategoryIds).toEqual([]);
  });

  it('translates the short ids the model sees and fails closed on errors', async () => {
    const seen: string[] = [];
    const plan = await regroupWithModel(cats, {
      call: async (_s, user) => {
        seen.push(user);
        return JSON.stringify({
          groups: [{ name: 'Boxes', categoryIds: ['c2', 'c3', 'c4'] }],
          descriptions: [{ productId: 'p2', descripcion: 'Caja de cuatro rolls' }],
        });
      },
    });
    expect(seen[0]).not.toContain('"B"');
    expect(plan!.groups[0]).toEqual({ name: 'Boxes', categoryIds: ['B', 'C', 'D'] });
    expect(plan!.descriptions).toEqual([{ productId: 'b1', descripcion: 'Caja de cuatro rolls' }]);

    expect(await regroupWithModel(cats, { call: async () => null })).toBeNull();
    expect(await regroupWithModel(cats, { call: async () => 'no es json' })).toBeNull();
    expect(await regroupWithModel(cats.slice(0, 2), { call: async () => '{}' })).toBeNull();
  });
});
