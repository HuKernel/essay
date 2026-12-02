import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import { isTableCellBackgroundColor } from "../../shared/table-cells";

function cellBackgroundColorAttributes() {
  return {
    backgroundColor: {
      default: null,
      parseHTML: (element: HTMLElement) => {
        const color = element.getAttribute("data-cell-background") || element.style.backgroundColor;
        return isTableCellBackgroundColor(color) ? color : null;
      },
      renderHTML: (attributes: Record<string, unknown>) => {
        const color = attributes.backgroundColor;
        // --cell-bg 供深色主题按比例混合，background-color 保证导出/复制出去的 HTML 仍有底色
        return isTableCellBackgroundColor(color)
          ? { "data-cell-background": color, style: `--cell-bg: ${color}; background-color: ${color}` }
          : {};
      }
    }
  };
}

export const StyledTableCell = TableCell.extend({
  // Tiptap 3 createAndFill 会选择 schema 中第一个 block；空单元格必须默认段落。
  content: "paragraph | block+",
  addAttributes() {
    return {
      ...this.parent?.(),
      ...cellBackgroundColorAttributes()
    };
  }
});

export const StyledTableHeader = TableHeader.extend({
  content: "paragraph | block+",
  addAttributes() {
    return {
      ...this.parent?.(),
      ...cellBackgroundColorAttributes()
    };
  }
});
