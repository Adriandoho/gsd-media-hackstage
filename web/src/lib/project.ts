/**
 * The name a room shows for the project open in Editing Room. Contract v1 has
 * no project name, so it is the name of the picked file without its
 * extension. The same rule as the Editing Room header (EditingRoom.tsx, `title`).
 */
export function projectTitle(source: { name: string; url: string | null } | null): string {
  if (!source) return 'Proiect nou';
  return source.url ? source.name.replace(/\.[^.]+$/, '') : 'Proiect de exemplu';
}
