declare module 'virtual:auwla-examples' {
  const samples: Record<string, string>;
  export default samples;
}

declare module 'virtual:auwla-website/docs' {
  export const navigationJson: string;
  export const searchSectionsJson: string;
  export const documentJson: Readonly<Record<string, string>>;
}
