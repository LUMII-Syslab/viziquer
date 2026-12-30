// import { _ } from 'vue-underscore';

var Size = function (editor) {
  var size = this;
  size.editor = editor;
  var stage = editor.getStage();
  size.state = { width: stage.width(), height: stage.height() };

  //the size of the whole diagram area in stage pixels (zoom included). The scene container
  //scrolls over it. Like the stage size before (see initViewport), it only grows.
  size.extent = { width: stage.width(), height: stage.height() };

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

    $(stage.content).css({ position: "sticky", left: 0, top: 0 });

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
        size.fitStageToContainer();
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

  updateSpacer: function () {
    var size = this;
    $(size.spacer).css({ width: size.extent.width, height: size.extent.height });
  },

  //Konva draws the nodes again for an export, so the whole diagram can be exported from the
  //small stage: fn(stage, width, height) is called with the stage placed where the old full-size
  //stage was, and the size of the whole diagram area. Pass the width and height to the export.
  withFullStage: function (fn) {
    var size = this;
    var stage = size.editor.getStage();

    var culling = size.editor.culling;

    var position = stage.position();
    culling.viewportChange(function () {
      stage.position(size.getStageOffset());
    });

    try {
      return fn(stage, size.extent.width, size.extent.height);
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

    var stage_offset = size.getStageOffset();
    size.resizeStage(
      Math.round(max_point.x * zoom.x + stage_offset.x),
      Math.round(max_point.y * zoom.y + stage_offset.y),
    );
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

  reset: function () {
    var size = this;
    var editor = size.editor;

    //stage offset (0, 0)
    editor.stage.position({ x: -size.scrollX, y: -size.scrollY });

    size.extent = { width: editor.width, height: editor.height };
    size.updateSpacer();
  },
};

export default Size;
