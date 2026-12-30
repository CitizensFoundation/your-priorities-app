// Both the page query and the windowed navigation query must break ties on
// the same id. Only identifiers chosen here are used in the SQL expression.
export function postOrderSql(filter: string, table: '"Post"' | "p") {
  const desc = ", " + table + ".id DESC";
  const asc = ", " + table + ".id ASC";
  switch (filter) {
    case "newest":
    case "random":
      return table + ".created_at DESC" + desc;
    case "oldest":
      return table + ".created_at ASC" + asc;
    case "alphabetical":
      return table + ".name ASC" + asc;
    case "most_debated":
      return table + ".counter_points DESC" + desc;
    default:
      return (
        "(" +
        table +
        ".counter_endorsements_up-" +
        table +
        ".counter_endorsements_down) DESC" +
        desc
      );
  }
}
