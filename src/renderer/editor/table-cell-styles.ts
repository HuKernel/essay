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
  },
  renderHTML({ HTMLAttributes }) {
    // 外层保留 <td>，内部包一层滚动容器以支持行高缩到小于文本高度时在格内滚动
    return ["td", HTMLAttributes, ["div", { class: "table-cell-scroll" }, 0]];
  }
});

export const StyledTableHeader = TableHeader.extend({
  content: "paragraph | block+",
  addAttributes() {
    return {
      ...this.parent?.(),
      ...cellBackgroundColorAttributes()
    };
  },
  renderHTML({ HTMLAttributes }) {
    return ["th", HTMLAttributes, ["div", { class: "table-cell-scroll" }, 0]];
  }
});
