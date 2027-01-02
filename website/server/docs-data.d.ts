declare module 'virtual:auwla-website/docs' {
  export const homeSamplesJson: string;
  export const searchSectionsJson: string;
  export const documentJson: Readonly<Record<string, string>>;
}

declare module 'virtual:auwla-website/docs-menu' {
  /** The pages of the docs, as the menu shows them. */
  export const docsMenu: { title: string; pages: { path: `/${string}`; title: string }[] }[];
}
