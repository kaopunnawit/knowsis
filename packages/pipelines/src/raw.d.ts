declare module '*?raw' {
  const text: string;
  export default text;
}
/** A file as a data: URL, which Vite builds from an import that ends in ?inline. */
declare module '*?inline' {
  const url: string;
  export default url;
}

/** The build's mode, which Vite writes in (the Studio the Knowsis App serves is built with --mode app); absent without Vite. */
interface ImportMeta {
  readonly env?: { readonly MODE?: string };
}
