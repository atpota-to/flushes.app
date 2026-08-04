// Ambient declarations for the /design-sync declaration build only.
//
// `tsc --emitDeclarationOnly` typechecks the whole program, and the program
// includes imports Next's own toolchain handles implicitly: CSS Modules and
// the one inlined public/ image. Next ships these in next-env.d.ts, which is
// scoped to the app build; this file is the equivalent for the types build.

declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}

declare module '*.css';

declare module '*.png' {
  const src: string;
  export default src;
}
