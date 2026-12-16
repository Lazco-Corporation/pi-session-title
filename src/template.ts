/**
 * The `{{name}}` substitution shared by the title prompt and the terminal
 * title. Both are user-written strings from the settings file, so both need
 * the same rule for a name that does not exist.
 */

/** Replace `{{name}}` with the matching variable. An unknown name is left as is. */
export function fillTemplate(template: string, variables: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = variables[key];
    // Leaving the placeholder visible tells the user which name they got
    // wrong. Replacing it with nothing would look like the value was empty.
    return value === undefined ? match : value;
  });
}
