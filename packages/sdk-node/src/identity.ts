/** These keys are derived from the envelope/context, never supplied by callers. */
export const SYSTEM_PROPERTIES = new Set([
  '$event_id', '$session_id', '$session_number', '$session_started_at', '$device_id',
  'distinct_id', '$user_id', '$customer_id', '$is_identified', '$email', '$window_id', '$current_url',
  '$pathname', '$referrer', '$browser', '$browser_version', '$os', '$os_version',
  '$device_type', '$timezone', '$timezone_offset_minutes',
]);
export function identifyEmail(input: Record<string, unknown>, enabled: boolean): { traits: Record<string, unknown>; email?: string | null } {
  const traits = { ...input };
  if (Object.hasOwn(traits, '$email')) {
    if (Object.hasOwn(traits, 'email') && traits.email !== traits.$email) throw new TypeError('Conflicting email traits');
    traits.email = traits.$email;
    delete traits.$email;
  }
  if (!enabled || !Object.hasOwn(traits, 'email')) return { traits };
  const raw = traits.email;
  if (raw === null) { delete traits.email; return { traits, email: null }; }
  if (typeof raw !== 'string') throw new TypeError('Invalid email trait');
  const email = raw.trim();
  if (new TextEncoder().encode(email).length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || /[\u0000-\u001f\u007f-\u009f]/.test(email)) throw new TypeError('Invalid email trait');
  const at = email.lastIndexOf('@');
  delete traits.email;
  return { traits, email: email.slice(0, at + 1) + email.slice(at + 1).toLowerCase() };
}
