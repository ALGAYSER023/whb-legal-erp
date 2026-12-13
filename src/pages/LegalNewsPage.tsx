import LegalNewsFeed from '../components/LegalNewsFeed';

/** صفحة الأخبار والتعميمات القضائية — لابتوب وجوال، وتعمل بلا إنترنت. */
export default function LegalNewsPage() {
  return (
    <div className="stack news-page">
      <section className="page-intro">
        <h2>الأخبار والتعميمات القضائية</h2>
        <p className="muted">
          قرارات وتعميمات مجلس القضاء الأعلى ووزارة العدل والنيابة العامة والمحكمة العليا، وقوانين ومبادئ حديثة من
          المصادر المعتمدة. تُسحب صامتة في الخلفية وتُحفظ محليًا للقراءة في أي وقت دون اتصال.
        </p>
      </section>
      <LegalNewsFeed />
    </div>
  );
}
