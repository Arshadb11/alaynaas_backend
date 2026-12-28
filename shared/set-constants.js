/**
 * SET BUILDER CONSTANTS — Single Source of Truth (ES module copy; set-constants.cjs is the server copy).
 *
 * The Discovery Set is built by the shopper: 4 perfumes in 10ml, chosen from the regular perfumes
 * (category "perfumes": no exclusives, oils, bakhoor or sets), plus a box colour.
 * The storefront reads these rules from the product API (product.builder), never from its own copy.
 */
const SET_BUILDERS = {
  'discovery-set': {
    picks: 4,
    pickSize: '10ml',
    pickCategory: 'perfumes',
    boxes: [
      { key: 'white', en: 'White box', ar: 'علبة بيضاء' },
      { key: 'black', en: 'Black box', ar: 'علبة سوداء' },
    ],
  },
  // Travel Set: 3 perfumes in 10ml, no box choice
  'travel-set': {
    picks: 3,
    pickSize: '10ml',
    pickCategory: 'perfumes',
    boxes: [],
  },
};

const builderFor = (slug) => SET_BUILDERS[String(slug || '')] || null;

export { SET_BUILDERS, builderFor };
