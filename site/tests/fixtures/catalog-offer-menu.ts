/**
 * Catalog shapes used by the WhatsApp offer resolver and the Promptfoo catalog suite.
 * The Nápoles rows mirror the public menu of Auto Pizzas Nápoles (Nov 2026):
 * the flavor is the product name, Grande is an option in the group "Tamaños",
 * and "Añadir extra" changes price according to the size.
 * The generic pizza is a second real shape: flavor in a group, size in `tamanos`.
 */

import { buildMenuSnapshot, type MenuSnapshot } from '../../app/api/wa-master/_lib/brain/menu';

const PIZZAS = 'a6c1c9bc-71cc-4eed-afa5-31721a012cfe';

function sizeGroups(extraNormal: number, extraGrande: number) {
  return {
    activadas: true,
    grupos: [
      {
        id: 'g_x8cpfu7o',
        nombre: 'Tamaños',
        tipo: 'unica',
        obligatorio: true,
        min: 1,
        max: 1,
        opciones: [
          { id: 'o_c9b2j0ab', nombre: 'Normal', precio: 0, activo: true },
          { id: 'o_bd7zdd4j', nombre: 'Grande', precio: 24000, activo: true },
        ],
      },
      {
        id: 'g_k2bxegrp',
        nombre: 'Extras',
        tipo: 'unica',
        obligatorio: false,
        min: 0,
        max: 1,
        opciones: [
          {
            id: 'o_y5ru4cxr',
            nombre: 'Añadir extra',
            precio: 0,
            activo: true,
            reglas_precio: [
              { cuando: { grupo: 'g_x8cpfu7o', opcion: 'o_c9b2j0ab' }, precio: extraNormal },
              { cuando: { grupo: 'g_x8cpfu7o', opcion: 'o_bd7zdd4j' }, precio: extraGrande },
            ],
          },
        ],
      },
    ],
  };
}

const quesoYBocadillo = {
  id: '8851cf86-18a5-465c-a2bc-d326a0594fbb',
  nombre: 'Queso y Bocadillo',
  descripcion: '',
  precio: 16000,
  disponible: true,
  categoria_id: PIZZAS,
  opciones_menu: {
    ...sizeGroups(2000, 5000),
    personalizacion: {
      version: 1,
      exclusiones: {
        activadas: true,
        titulo: 'Quitar',
        ingredientes: [
          { id: 'r_s42cxmcq', nombre: 'Queso' },
          { id: 'r_lem867x4', nombre: 'Bocadillo' },
        ],
      },
    },
  },
};

const margarita = {
  id: '8212f2c3-3b56-4eb9-89e9-5e44c78de1cf',
  nombre: 'Margarita',
  descripcion: '',
  precio: 16000,
  disponible: true,
  categoria_id: PIZZAS,
  opciones_menu: {
    ...sizeGroups(2000, 5000),
    personalizacion: {
      version: 1,
      exclusiones: {
        activadas: true,
        titulo: 'Quitar',
        ingredientes: [{ id: 'r_cy7g52ir', nombre: 'Queso' }],
      },
    },
  },
};

const hawaiana = {
  id: 'p_hawaiana',
  nombre: 'Hawaiana',
  precio: 18000,
  disponible: false,
  categoria_id: PIZZAS,
  opciones_menu: sizeGroups(2000, 5000),
};

const genericPizza = {
  id: 'p_generica',
  nombre: 'Pizza',
  descripcion: '',
  precio: 0,
  disponible: true,
  categoria_id: PIZZAS,
  opciones_menu: {
    activadas: true,
    tamanos: [
      { id: 't_per', label: 'Personal', precio: 10000 },
      { id: 't_gra', label: 'Grande', precio: 18000 },
    ],
    grupos: [
      {
        id: 'g_sabor',
        nombre: 'Sabores',
        tipo: 'unica',
        obligatorio: true,
        min: 1,
        max: 1,
        opciones: [
          { id: 'o_byq', nombre: 'Bocadillo y queso', precio: 0, activo: true },
          { id: 'o_pep', nombre: 'Pepperoni', precio: 1500, activo: true },
        ],
      },
      {
        id: 'g_comp',
        nombre: 'Complementos',
        tipo: 'multiple',
        obligatorio: false,
        min: 0,
        max: 2,
        opciones: [
          { id: 'o_maiz', nombre: 'Maíz', precio: 0, activo: true },
          { id: 'o_exq', nombre: 'Extra queso', precio: 2000, activo: true },
        ],
      },
    ],
    ajustes: [{ id: 'a_serv', label: 'Servilleta', precio: 0, tipo: 'checkbox' }],
    personalizacion: {
      version: 1,
      exclusiones: {
        activadas: true,
        titulo: 'Quitar',
        ingredientes: [{ id: 'r_ore', nombre: 'Orégano' }],
      },
    },
  },
};

function source(productos: unknown[]) {
  return {
    comercio: {
      id: 'shop-napoles',
      slug: 'auto-pizzas-napoles',
      nombre: 'Auto Pizzas Nápoles',
      moneda: 'COP',
      en_linea: true,
    },
    categorias: [
      { id: PIZZAS, nombre: 'PIZZAS' },
      { id: '93409411-746f-442a-bafc-a945f5c38d86', nombre: 'BEBIDAS' },
    ],
    productos,
    checkoutExchange: { currencies: ['COP'] },
    isOnline: true,
  };
}

export function napolesOfferSnapshot(): MenuSnapshot {
  return buildMenuSnapshot(source([quesoYBocadillo, margarita, hawaiana]) as never);
}

export function genericOfferSnapshot(): MenuSnapshot {
  return buildMenuSnapshot(source([genericPizza]) as never);
}

export function mixedOfferSnapshot(): MenuSnapshot {
  return buildMenuSnapshot(source([quesoYBocadillo, margarita, genericPizza, hawaiana]) as never);
}
