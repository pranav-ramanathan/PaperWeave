/** The sheet's contents: a link to each section, in the sheet's order; one shows only when its section does. */
export function OnThisPage({
  showLabels,
  showBibliography,
  showData,
  showReview,
  owner,
}: {
  showLabels: boolean;
  showBibliography: boolean;
  showData: boolean;
  showReview: boolean;
  owner: boolean;
}) {
  return (
    <nav aria-label="On this page" className="onpage">
      <a href="#files">Files</a>
      {showReview && <a href="#review">Review</a>}
      <a href="#people">People</a>
      {owner && <a href="#invite">Invite someone</a>}
      <a href="#revisions">Revisions</a>
      {showBibliography && <a href="#bibliography">Bibliography</a>}
      {showData && <a href="#data">Data</a>}
      {showLabels && <a href="#labels">Labels and references</a>}
      <a href="#language">Language</a>
      <a href="#assistance">Writing assistance</a>
    </nav>
  );
}
