export function createSubmissionGate() {
  let submitting = false;

  return {
    begin() {
      if (submitting) return false;
      submitting = true;
      return true;
    },
    finish() {
      submitting = false;
    },
  };
}
