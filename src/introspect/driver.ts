/**
 * Lazily load an optional database driver. Keeping these out of the static
 * import graph means dump-only users (and anyone targeting just one engine)
 * don't need every native dependency installed.
 */
export async function requireDriver<T>(pkg: string, label: string): Promise<T> {
  try {
    return (await import(/* @vite-ignore */ pkg)) as T;
  } catch {
    // "mysql2/promise" is an import path, not the name of a package to install.
    const [name] = pkg.split("/");
    throw new Error(
      `${label} support needs the "${name}" package. Install it with:\n  npm install ${name}`,
    );
  }
}
