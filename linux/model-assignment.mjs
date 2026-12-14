export const maxResponsibilities = 2000;
export const legacyRoleLimit = 120;
const separator = "\n负责的工作：\n";

// Earlier servers preserve only the role. Keep short assignments portable across upgrades.
export function assignmentOf(model) {
  const role = model.role || "";
  const split = role.indexOf(separator);
  return {
    role: split < 0 ? role : role.slice(0, split),
    responsibilities:
      model.responsibilities ??
      (split < 0 ? "" : role.slice(split + separator.length)),
  };
}

export function legacyAssignment(role, responsibilities) {
  return responsibilities.trim()
    ? role.trim() + separator + responsibilities.trim()
    : role.trim();
}
