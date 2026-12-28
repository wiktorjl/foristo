import { Globe, Search } from 'lucide-react';

// Asks before a web search leaves the app, showing exactly what would be sent.
export function WebSearchRequest({ query, onAnswer }) {
  return <section className="lena-proposal lena-web-request" aria-label="Web search to allow">
    <strong className="lena-proposal-heading"><Globe size={15} aria-hidden="true"/>Lena wants to search the web</strong>
    <p className="lena-web-query">{query}</p>
    <small>These words are sent to Brave Search. Choose Don’t search if they contain anything private.</small>
    <div className="lena-decisions">
      <button className="lena-primary" onClick={() => onAnswer(true)}><Search size={14} aria-hidden="true"/>Search</button>
      <button onClick={() => onAnswer(false)}>Don’t search</button></div>
  </section>;
}

// The searches behind an answer and the pages they found, as the search service
// returned them rather than as the model wrote them down.
export function WebSearches({ searches }) {
  return <details className="lena-web-searches"><summary>{searches.length === 1 ? 'Searched the web once' : `Searched the web ${searches.length} times`}</summary>
    {searches.map(({ query, pages }, index) => <div key={index}>
      <small>{query}</small>
      {pages.length ? <ul>{pages.map(({ title, url }) => <li key={url}>
        <a href={url} target="_blank" rel="noopener noreferrer" title={url}>{title}</a> <small>{new URL(url).hostname}</small></li>)}</ul>
        : <p>Nothing was found.</p>}
    </div>)}
  </details>;
}
