export const NAV_QUERY = `*[_type == "navigation"][0] {
  ...,
  "shopPromo": { ...shopPromo, "imageUrl": shopPromo.image.asset->url },
  "explorePromo": { ...explorePromo, "imageUrl": explorePromo.image.asset->url },
  "supportPromo": { ...supportPromo, "imageUrl": supportPromo.image.asset->url },
  "mothersDayPromo": { ...mothersDayPromo, "imageUrl": mothersDayPromo.image.asset->url },
  shopCategories[] { ..., "imageUrl": categoryImage.asset->url }
}`;
