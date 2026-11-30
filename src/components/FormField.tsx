/** حقل نموذج موحّد: عنوان فوق عنصر الإدخال — مستخدم في صفحات التركة والتحكيم. */
export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label>
      {label}
      {children}
    </label>
  );
}

export default Field;
