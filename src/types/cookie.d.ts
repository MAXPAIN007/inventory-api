// cookie@0.7 ships no type declarations. Only the part we use is declared.
declare module "cookie" {
  export function parse(str: string): Record<string, string | undefined>;
}
