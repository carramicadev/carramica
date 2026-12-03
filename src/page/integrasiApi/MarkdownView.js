import React from "react";

// Penampil Markdown kecil untuk dokumentasi API (judul, paragraf, daftar,
// tabel, blok kode, kutipan, `kode`, **tebal**). Membuat elemen React,
// tanpa dangerouslySetInnerHTML.

const inline = (text, keyPrefix) => {
  const parts = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let match;
  let i = 0;
  while ((match = regex.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("`")) {
      parts.push(
        <code key={`${keyPrefix}-${i++}`} style={styles.inlineCode}>
          {token.slice(1, -1)}
        </code>
      );
    } else {
      parts.push(<strong key={`${keyPrefix}-${i++}`}>{token.slice(2, -2)}</strong>);
    }
    last = match.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
};

const splitRow = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());

const MarkdownView = ({ markdown }) => {
  const lines = markdown.split("\n");
  const blocks = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    const b = blocks.length; // stable id for keys inside this block

    if (line.startsWith("```")) {
      const code = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++;
      blocks.push(
        <pre key={key++} style={styles.pre}>
          <code>{code.join("\n")}</code>
        </pre>
      );
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const Tag = `h${Math.min(level + 1, 6)}`;
      blocks.push(
        <Tag key={key++} style={styles[`h${level}`]}>
          {inline(heading[2], `h${b}`)}
        </Tag>
      );
      i++;
      continue;
    }

    if (line.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      const [head, , ...body] = rows;
      blocks.push(
        <div key={key++} className="table-responsive" style={{ marginBottom: 16 }}>
          <table className="table table-bordered table-sm" style={{ fontSize: 13 }}>
            <thead className="table-light">
              <tr>
                {splitRow(head).map((cell, c) => (
                  <th key={c}>{inline(cell, `th${b}-${c}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, r) => (
                <tr key={r}>
                  {splitRow(row).map((cell, c) => (
                    <td key={c}>{inline(cell, `td${b}-${r}-${c}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (line.startsWith(">")) {
      const quote = [];
      while (i < lines.length && lines[i].startsWith(">")) quote.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push(
        <div key={key++} style={styles.quote}>
          {quote.map((q, n) => (
            <div key={n}>{inline(q, `q${b}-${n}`)}</div>
          ))}
        </div>
      );
      continue;
    }

    if (/^\s*(-|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items = [];
      while (i < lines.length && /^\s*(-|\d+\.)\s+/.test(lines[i])) {
        const nested = /^\s{2,}/.test(lines[i]);
        items.push({ nested, text: lines[i].replace(/^\s*(-|\d+\.)\s+/, "") });
        i++;
      }
      const ListTag = ordered ? "ol" : "ul";
      blocks.push(
        <ListTag key={key++} style={{ marginBottom: 16 }}>
          {items.map((item, n) => (
            <li key={n} style={item.nested ? { marginLeft: 24, listStyle: "circle" } : undefined}>
              {inline(item.text, `li${b}-${n}`)}
            </li>
          ))}
        </ListTag>
      );
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s|```|\||>|\s*(-|\d+\.)\s+)/.test(lines[i])
    ) {
      para.push(lines[i++]);
    }
    blocks.push(
      <p key={key++} style={{ marginBottom: 12 }}>
        {inline(para.join(" "), `p${b}`)}
      </p>
    );
  }

  return <div style={{ fontSize: 14, lineHeight: 1.6, color: "#212529" }}>{blocks}</div>;
};

const styles = {
  h1: { fontSize: 24, fontWeight: 700, margin: "8px 0 16px" },
  h2: { fontSize: 19, fontWeight: 700, margin: "28px 0 12px", paddingBottom: 6, borderBottom: "1px solid #e9ecef" },
  h3: { fontSize: 16, fontWeight: 700, margin: "20px 0 10px", color: "#3D5E54" },
  h4: { fontSize: 14, fontWeight: 700, margin: "16px 0 8px" },
  pre: {
    background: "#1e1e1e",
    color: "#e6e6e6",
    padding: 14,
    borderRadius: 8,
    fontSize: 12.5,
    overflowX: "auto",
    marginBottom: 16,
  },
  inlineCode: {
    background: "#f1f3f5",
    color: "#c2255c",
    padding: "1px 5px",
    borderRadius: 4,
    fontSize: "90%",
  },
  quote: {
    borderLeft: "4px solid #3D5E54",
    background: "#f1f7f5",
    padding: "10px 14px",
    borderRadius: 6,
    marginBottom: 16,
  },
};

export default MarkdownView;
