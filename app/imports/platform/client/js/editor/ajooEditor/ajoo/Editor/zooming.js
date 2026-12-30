// import { _ } from 'vue-underscore';

var Zoom = function (editor) {
  var zoom = this;
  zoom.editor = editor;

  zoom.x = 1;
  zoom.y = 1;
  zoom.step = 0.1;

  zoom.min = 0.3;
  zoom.max = 2.5;
};

Zoom.prototype = {
  zoomIn: function () {
    var zoom = this;
    zoom.zooming(1);
  },

  zoomOut: function () {
    var zoom = this;
    zoom.zooming(-1);
  },

  //zooms so that the whole diagram fits into the visible part of the editor, and scrolls to the
  //diagram's top left corner. A small diagram is not enlarged above 1:1.
  zoomToFit: function () {
    var zoom = this;
    var editor = zoom.editor;
    var size = editor.size;
    var container = size.container;

    var bounds = zoom.getDiagramBounds();

    //the diagram is empty
    if (!bounds) return;

    //the space around the diagram, in screen pixels
    var padding = 20;

    var view_width = container.clientWidth - 2 * padding;
    var view_height = container.clientHeight - 2 * padding;

    //the editor is not displayed
    if (view_width <= 0 || view_height <= 0) return;

    var diagram_width = Math.max(bounds.x2 - bounds.x1, 1);
    var diagram_height = Math.max(bounds.y2 - bounds.y1, 1);

    var new_zoom = Math.min(view_width / diagram_width, view_height / diagram_height, 1);

    //rounded down to 2 decimals, and kept in the allowed range (scale ignores values outside it)
    new_zoom = Math.floor(new_zoom * 100) / 100;
    new_zoom = Math.min(Math.max(new_zoom, zoom.min), zoom.max);

    zoom.scale(new_zoom, new_zoom);

    //the diagram's top left corner in the scrolled area (see Editor/size.js)
    var offset = size.getStageOffset();
    container.scrollLeft = Math.max(Math.round(offset.x + bounds.x1 * new_zoom - padding), 0);
    container.scrollTop = Math.max(Math.round(offset.y + bounds.y1 * new_zoom - padding), 0);

    //moves the stage at once, without waiting for the scroll event
    size.updateViewport();
  },

  //the bounding box {x1, y1, x2, y2} of all elements, in diagram coordinates (without the zoom),
  //or null if the diagram is empty. The selected elements are in the drag layer.
  getDiagramBounds: function () {
    var zoom = this;
    var editor = zoom.editor;

    //the bounding boxes computed by the culling also include the lines and the compartments
    //outside the boxes, and they work with the numbers stored as strings in the styles
    var culling = editor.culling;
    var identity = new Konva.Transform();

    var bounds = null;
    _.each(["ShapesLayer", "DragLayer"], function (layer_name) {
      var layer = editor.getLayer(layer_name);
      _.each(layer.getChildren(), function (child) {
        var child_bounds = culling.getBounds(child, identity);
        if (!child_bounds) return;

        if (!bounds) {
          bounds = child_bounds;
        } else {
          bounds.x1 = Math.min(bounds.x1, child_bounds.x1);
          bounds.y1 = Math.min(bounds.y1, child_bounds.y1);
          bounds.x2 = Math.max(bounds.x2, child_bounds.x2);
          bounds.y2 = Math.max(bounds.y2, child_bounds.y2);
        }
      });
    });

    return bounds;
  },

  zoomTo100: function () {
    var zoom = this;
    zoom.scale(1, 1);
  },

  zooming: function (zoom_direction, step) {
    var zoom = this;
    var editor = zoom.editor;

    var zoom_x = zoom.x;
    var zoom_y = zoom.y;

    var zoom_step = zoom.step;
    if (step) zoom_step = step;

    var new_x = zoom_x + zoom_step * zoom_direction;
    var new_y = zoom_y + zoom_step * zoom_direction;

    zoom.scale(new_x, new_y);
  },

  scale: function (new_x, new_y, is_refresh_not_needed) {
    var zoom = this;
    var editor = zoom.editor;

    if (!new_x) new_x = zoom.x;

    if (!new_y) new_y = zoom.y;

    if (new_x > zoom.max || new_y > zoom.max) {
      return;
    } else if (new_x < zoom.min || new_y < zoom.min) {
      return;
    }

    editor.grid.step = Math.round(editor.grid.initialStep * new_x);

    //shapes layer
    var shapes_layer = editor.getLayer("ShapesLayer");
    shapes_layer.setScale({ x: new_x, y: new_y });

    //drag layer
    var drag_layer = editor.getLayer("DragLayer");
    drag_layer.setScale({ x: new_x, y: new_y });

    //drawing layer
    var drawing_layer = editor.getLayer("DrawingLayer");
    drawing_layer.setScale({ x: new_x, y: new_y });

    if (!is_refresh_not_needed) {
      shapes_layer.draw();
      drag_layer.draw();
      drawing_layer.draw();
    }

    //set before recomputeStageBorders, which computes the diagram area with the zoom
    //(it used the previous zoom, so after zooming in the diagram area could be too small)
    editor.zoom.x = new_x;
    editor.zoom.y = new_y;

    var size = editor.size;
    size.recomputeStageBorders();

    if (editor.grid.isGridEnabled) {
      editor.grid.removeGrid();
      editor.grid.showGrid();
    }
  },

  reset: function () {
    var zoom = this;
    zoom.x = 1;
    zoom.y = 1;

    zoom.scale(1, 1);
  },
};

export default Zoom;
