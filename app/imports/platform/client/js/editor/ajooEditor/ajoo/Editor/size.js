// import { _ } from 'vue-underscore';

var Size = function (editor) {
  var size = this;
  size.editor = editor;
  var stage = editor.getStage();
  size.state = { width: stage.width(), height: stage.height() };

  //the size of the whole diagram area in stage pixels (zoom included). The scene container
  //scrolls over it, and the exports draw it. It grows while elements are moved or resized, and
  //recomputeStageBorders sets it to what the diagram needs (see fitExtent).
  size.extent = { width: stage.width(), height: stage.height() };
  //it is never smaller than the editor at the start
  size.minExtent = { width: size.extent.width, height: size.extent.height };

  size.initViewport();
};

Size.prototype = {
  //The stage, and so every layer canvas, is only as large as the visible part of the scene
  //container. Before, the stage was as large as the whole diagram, and its canvas memory grew
  //with the diagram size and the zoom. Now the scene container scrolls over an empty element
  //of the diagram's size (the extent), the stage stays in its top left corner (position: sticky),
  //and the stage position is shifted by the scroll offset, so that it shows the scrolled-to part.
  //The stage container is still the scene container, which is the element that scrolls.
  initViewport: function () {
    var size = this;
    var editor = size.editor;
    var stage = editor.getStage();

    var container = stage.container();
    size.container = container;
    size.scrollX = container.scrollLeft;
    size.scrollY = container.scrollTop;

    //The pane's size can have a fraction of a pixel (its width is a percentage, and on a zoomed page
    //its height too), which clientWidth and clientHeight round up: the limits keep the stage from
    //reaching out of the pane by that fraction, as this brought up the scroll bars
    $(stage.content).css({
      position: "sticky",
      left: 0,
      top: 0,
      "max-width": "100%",
      "max-height": "100%",
      overflow: "hidden",
    });

    size.spacer = $("<div class='ajoo-scene-extent'></div>")
      .css({
        position: "absolute",
        left: 0,
        top: 0,
        visibility: "hidden",
        "pointer-events": "none",
      })
      .appendTo(container)[0];
    size.updateSpacer();

    $(container).on("scroll", function () {
      size.updateViewport();
    });

    //resizes the stage with the scene container (window or editor pane resize, scroll bars)
    if (typeof ResizeObserver !== "undefined") {
      size.resizeObserver = new ResizeObserver(function () {
        if (!container.isConnected) {
          size.resizeObserver.disconnect();
          return;
        }
        //scroll bars that come and go change only the inner size. They do so while elements are
        //dragged, when the diagram area must not shrink.
        if (container.offsetWidth !== size.paneWidth || container.offsetHeight !== size.paneHeight) {
          size.fitToPane();
        } else {
          size.fitStageToContainer();
        }
      });
      size.resizeObserver.observe(container);
    }

    size.fitStageToContainer();
  },

  //the stage position without the scroll offset: (0, 0) unless the stage was dragged (panning).
  //Code that used stage.x() and stage.y() when the stage was as large as the diagram uses this.
  getStageOffset: function () {
    var size = this;
    var stage = size.editor.getStage();
    return { x: stage.x() + size.scrollX, y: stage.y() + size.scrollY };
  },

  //sets that offset (zooming out uses it to keep the diagram where it is, see zoomTo in
  //zooming.js); the scroll position stays
  setStageOffset: function (x, y) {
    var size = this;
    var stage = size.editor.getStage();
    size.editor.culling.viewportChange(function () {
      stage.position({ x: x - size.scrollX, y: y - size.scrollY });
    });
  },

  updateViewport: function () {
    var size = this;
    var stage = size.editor.getStage();

    var offset = size.getStageOffset();
    size.scrollX = size.container.scrollLeft;
    size.scrollY = size.container.scrollTop;

    //only the visible area changes: keeps the cached bounding boxes of the culling
    size.editor.culling.viewportChange(function () {
      stage.position({ x: offset.x - size.scrollX, y: offset.y - size.scrollY });
      stage.batchDraw();
    });
  },

  fitStageToContainer: function () {
    var size = this;
    var stage = size.editor.getStage();

    var width = size.container.clientWidth;
    var height = size.container.clientHeight;

    //the container is not displayed
    if (!width || !height) return;

    if (width !== stage.width() || height !== stage.height()) {
      size.editor.culling.viewportChange(function () {
        stage.size({ width: width, height: height });
      });
    }

    size.updateViewport();
  },

  //The area is at least as large as the pane, and a scroll bar takes some of the pane: in a direction
  //in which the area is not larger than the whole pane there is nothing to scroll to. With a spacer
  //there, the scroll bar of one direction also brought up that of the other, at 99%.
  updateSpacer: function () {
    var size = this;
    var container = size.container;
    var is_wider = size.extent.width > container.offsetWidth || container.scrollLeft > 0;
    var is_higher = size.extent.height > container.offsetHeight || container.scrollTop > 0;
    //1 and not 0: an element without an area does not make the container scroll in the other direction
    $(size.spacer).css({
      width: is_wider ? size.extent.width : 1,
      height: is_higher ? size.extent.height : 1,
    });
  },

  //Konva draws the nodes again for an export, so the whole diagram can be exported from the
  //small stage: fn(stage, width, height) is called with the stage placed at the diagram's origin,
  //and the size of the whole diagram area. Pass the width and height to the export.
  withFullStage: function (fn) {
    var size = this;
    var stage = size.editor.getStage();

    var culling = size.editor.culling;

    //from the diagram's origin, without the stage offset that zooming out (or panning) leaves:
    //it would be an empty margin in the image
    var offset = size.getStageOffset();
    var position = stage.position();
    culling.viewportChange(function () {
      stage.position({ x: 0, y: 0 });
    });

    try {
      return fn(
        stage,
        Math.max(size.extent.width - Math.round(offset.x), 1),
        Math.max(size.extent.height - Math.round(offset.y), 1),
      );
    } finally {
      culling.viewportChange(function () {
        stage.position(position);
      });
    }
  },

  recomputeStageBorders: function () {
    var size = this;
    var editor = size.editor;

    var stage = editor.getStage();

    //max x and max y values of the canvas
    var max_x = 0;
    var max_y = 0;

    //var selected = editor.getSelectedElements();
    //var max_point = size.computeActualSize(selected);

    var max_point = size.computeActualSize();

    var zoom = editor.getZoom();
    //size.resizeStage((max_point.x + max_point.minX) * zoom.x, (max_point.y + max_point.minY) * zoom.y);
    //size.resizeStage((max_point.x) * zoom.x, (max_point.y) * zoom.y);

    //what the diagram needs: its elements and the margin that resizeStage adds when it grows
    //(fitExtent adds the stage offset, which zooming changes)
    size.contentExtent = {
      width: Math.round(max_point.x * zoom.x) + 200,
      height: Math.round(max_point.y * zoom.y) + 200,
    };
    size.fitExtent();
  },

  //Sets the diagram area to what the diagram needs, so that it also shrinks (before, it only grew:
  //after zooming in and out, the scroll bars and the exports kept the empty space). Never smaller
  //than the editor at the start, nor than the part scrolled to, so that the view does not jump.
  fitExtent: function () {
    var size = this;
    var editor = size.editor;
    var container = size.container;
    var content = size.contentExtent;
    if (!content) return;
    var offset = size.getStageOffset();

    //the elements need more than the pane only if less than half of their margin (200) is left in it,
    //as in resizeStage: the whole margin gave scroll bars to diagrams that are completely visible
    var content_width = content.width + Math.round(offset.x);
    var content_height = content.height + Math.round(offset.y);
    if (content_width - 100 <= container.offsetWidth) content_width = 0;
    if (content_height - 100 <= container.offsetHeight) content_height = 0;

    var width = Math.max(
      content_width,
      size.minExtent.width,
      container.scrollLeft + container.clientWidth,
    );
    var height = Math.max(
      content_height,
      size.minExtent.height,
      container.scrollTop + container.clientHeight,
    );
    var has_changed = width !== size.extent.width || height !== size.extent.height;

    size.extent = { width: width, height: height };
    //also when the area is the same: the pane can have another size
    size.updateSpacer();
    if (!has_changed) return;

    if (editor.grid && editor.grid.isGridEnabled) {
      editor.removeGrid();
      editor.showGrid();
    }
  },

  computeActualSize: function (elements) {
    var size = this;
    var editor = size.editor;

    if (!elements) {
      elements = editor.getElements();
    }

    var max_x = 0;
    var max_y = 0;

    var min_x = Infinity;
    var min_y = Infinity;

    _.each(elements, function (elem) {
      if (elem.type === "Line") return;

      var elem_size = elem.getElementPosition();

      max_x = Math.max(elem_size.x + elem_size.width || 0, max_x);
      max_y = Math.max(elem_size.y + elem_size.height || 0, max_y);

      min_x = Math.min(min_x, elem_size.x);
      min_y = Math.min(min_y, elem_size.y);
    });

    return { x: max_x, y: max_y, minX: min_x, minY: min_y };
  },

  resizeStage: function (max_x, max_y, is_refresh_not_needed) {
    var size = this;
    var editor = size.editor;

    //the current width and height of the diagram area (the stage size, before the stage was
    //limited to the visible part)
    var stage_max_x = size.extent.width;
    var stage_max_y = size.extent.height;

    const distance = 100;
    var has_changed = false;

    //editor container and its width and height
    if (stage_max_x - max_x < distance) {
      stage_max_x = Math.round(Math.max(max_x + 200, stage_max_x));
      has_changed = true;
    }

    if (stage_max_y - max_y < distance) {
      stage_max_y = Math.round(Math.max(max_y + 200, stage_max_y));
      has_changed = true;
    }

    if (has_changed) {
      size.setSize(stage_max_x, stage_max_y);
    }

    if (has_changed && editor.grid && editor.grid.isGridEnabled) {
      editor.removeGrid();
      editor.showGrid();
    }
  },

  //grows the diagram area, which the scene container scrolls over (the scene container
  //has overflow: auto, so it shows the scroll bars when they are needed)
  setSize: function (new_width, new_height) {
    var size = this;

    size.extent.width = Math.max(size.extent.width, Math.round(new_width));
    size.extent.height = Math.max(size.extent.height, Math.round(new_height));
    size.updateSpacer();
  },

  //The editor's pane was resized (the window, a border of the pane, another pane hidden or shown):
  //makes the diagram area as large as the diagram needs, and at least as large as the pane is now.
  //Without it a smaller pane kept scroll bars for the empty space of its earlier size.
  fitToPane: function () {
    var size = this;
    var container = size.container;

    size.paneWidth = container.offsetWidth;
    size.paneHeight = container.offsetHeight;
    //the pane is not displayed
    if (!size.paneWidth || !size.paneHeight) return;

    size.editor.palette.fitToHeight($(container).height());
    size.fitStageToContainer();

    size.minExtent = { width: 0, height: 0 };
    size.recomputeStageBorders();
    size.minExtent = { width: container.clientWidth, height: container.clientHeight };

    //scroll bars that are not needed any more go only after this, and leave their place in the pane
    requestAnimationFrame(function () {
      var stage = size.editor.getStage();
      if (
        container.isConnected &&
        (container.clientWidth !== stage.width() || container.clientHeight !== stage.height())
      ) {
        size.fitToPane();
      }
    });
  },

  reset: function () {
    var size = this;
    var editor = size.editor;

    //stage offset (0, 0)
    editor.stage.position({ x: -size.scrollX, y: -size.scrollY });

    size.extent = { width: editor.width, height: editor.height };
    size.minExtent = { width: editor.width, height: editor.height };
    size.contentExtent = undefined;
    size.updateSpacer();
  },
};

export default Size;
