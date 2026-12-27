// cookie@0.7 ships no type declarations. Only the parts we use are declared.
declare module "cookie" {
  export function parse(str: string): Record<string, string | undefined>;
  export function serialize(
    name: string,
    value: string,
    options?: {
      httpOnly?: boolean;
      maxAge?: number;
      path?: string;
      sameSite?: boolean | "strict" | "lax" | "none";
      secure?: boolean;
    },
  ): string;
}
