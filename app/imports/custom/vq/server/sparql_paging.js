import { Generator, Parser, Wildcard } from 'sparqljs';

const parse = (query) => new Parser({ skipValidation: true }).parse(query);

// NOTE: returns null if sparqljs cannot parse the query, for example because of vendor syntax or undeclared prefixes
export function parseQuery(query) {
  try {
    const parsedQuery = parse(query);
    // NOTE: the generated text can be invalid, for example with several HAVING conditions
    parse(new Generator().stringify(parsedQuery));
    return parsedQuery;
  } catch {
    return null;
  }
}

// Reads one page without wrapping the query, so that ORDER BY keeps working
export function buildPageQuery(parsedQuery, limit, offset = 0) {
  return new Generator().stringify({
    ...parsedQuery,
    offset: (parsedQuery.offset ?? 0) + offset,
    limit: Math.min(limit, Math.max((parsedQuery.limit ?? Infinity) - offset, 0)),
  });
}

export function buildCountQuery(parsedQuery, variable, maxRows) {
  const { from, prefixes, order, ...subquery } = parsedQuery;

  return new Generator().stringify({
    type: 'query',
    queryType: 'SELECT',
    prefixes,
    from,
    variables: [{
      expression: { type: 'aggregate', aggregation: 'COUNT', distinct: false, expression: new Wildcard() },
      variable: { termType: 'Variable', value: variable },
    }],
    where: [{ type: 'group', patterns: [{ ...subquery, limit: subquery.limit ?? maxRows }] }],
  });
}
