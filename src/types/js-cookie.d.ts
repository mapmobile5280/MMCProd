// js-cookie ships without types and @types/js-cookie is not a dependency.
// Only the calls this project makes are declared.
declare module "js-cookie" {
  const Cookies: {
    get(name: string): string | undefined;
    set(name: string, value: string, options?: Record<string, unknown>): string | undefined;
    remove(name: string, options?: Record<string, unknown>): void;
  };
  export default Cookies;
}
