import type { PublicationTitle } from "./Publication";

export type TitleFormat = "SERIES" | "MOVIE" | "SHORT_FILM";

export const formats: Record<TitleFormat, string> = {
  SERIES: "Series",
  MOVIE: "Movie",
  SHORT_FILM: "Short film",
};

export type LibraryAsset = {
  id: string;
  state: string;
  providerLibraryId?: string | null;
  providerVideoId?: string | null;
  captions?: Record<string, string> | null;
};

export type LibraryTrailer = {
  id: string;
  approvedForPreview: boolean;
  asset: LibraryAsset;
};

export type Title = Partial<PublicationTitle> & {
  id: string;
  name: string;
  format: TitleFormat;
  state: string;
  updatedAt: string;
  posterUrl?: string | null;
  synopsis?: string | null;
  credits?: Record<string, string>;
  rights?: Array<{
    territory: string;
    startsAt: string;
    endsAt: string | null;
  }>;
  rating?: string | null;
  genres?: string[];
  languages?: string[];
  descriptors?: string[];
  indiaAvailable?: boolean;
  assets?: LibraryAsset[];
  trailers?: LibraryTrailer[];
  seasons?: Array<{
    id: string;
    number: number;
    name?: string | null;
    episodes?: Array<{
      id: string;
      number: number;
      name?: string | null;
      assets?: LibraryAsset[];
    }>;
  }>;
  artworks?: Array<{
    id: string;
    altText: string;
    originalUrl: string;
    width: number;
    height: number;
    crops: Array<{
      kind: string;
      url: string;
      altText: string;
      width: number;
      height: number;
    }>;
  }>;
};
