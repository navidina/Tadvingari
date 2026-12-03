/** Template catalog: Persian categories/occasions, normalized search, seasonal featured shelves. */
export { CATALOG_CATEGORIES, COLLECTIONS, catalogCategories, inCollection, type CatalogCategory, type CategorySummary, type CollectionKey } from './categories';
export { featuredCatalog, featuredTemplates, type FeaturedCatalog, type FeaturedOptions, type FeaturedSection } from './featured';
export { compact, normalizeForSearch, stem, tokenize } from './normalize';
export {
  OCCASION_INFO,
  PERSIAN_SEASONS,
  activeOccasions,
  calendarDate,
  inWindow,
  seasonOfMonth,
  type ActiveOccasion,
  type OccasionInfo,
  type OccasionWindow,
  type PersianSeason,
} from './occasions';
export { createQuickVideoDoc, templateAssetParams, type QuickVideoOptions } from './quick-video';
export { searchTemplateHits, searchTemplates, type TemplateSearchFilters, type TemplateSearchHit, type TemplateSearchOptions } from './search';
