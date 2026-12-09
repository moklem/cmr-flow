// Pure constants and types shared by the server search and the header search box (safe for the browser).

export const SEARCH_MIN_CHARS = 2;
export const SEARCH_MAX_CHARS = 100;

export type SearchHit = {
  id: string;
  publicId: string;
  origin: string;
  orderRef: string | null;
  consigneeName: string | null;
  deliveryCity: string | null;
  reviewStatus: string;
  createdAt: string;
};
