// import { _ } from 'vue-underscore';

//the modifier key of the wheel zoom (see enableWheelZoom): Command on a Mac, Ctrl elsewhere.
//On a Mac, Ctrl + wheel zooms the whole screen (a macOS setting), so Ctrl is left to the system.
function get_wheel_zoom_key() {
  var platform =
    (navigator.userAgentData && navigator.userAgentData.platform) ||
    navigator.platform ||
    "";
  return /mac/i.test(platform) ? "metaKey" : "ctrlKey";
}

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

  //multiplies the zoom by the factor (kept in the allowed range) and scrolls so that the diagram
  //point at the mouse position (client_x, client_y), as in a mouse event, stays under the mouse.
  //Near the diagram's left or top edge the point can move, as the scene does not scroll beyond it.
  zoomAt: function (factor, client_x, client_y) {
    var zoom = this;
    var editor = zoom.editor;
    var size = editor.size;
    var container = size.container;

    var old_zoom = zoom.x;
    var new_zoom = Math.min(Math.max(old_zoom * factor, zoom.min), zoom.max);
    if (new_zoom === old_zoom) return;

    //the mouse position in the visible part of the scene
    var rect = container.getBoundingClientRect();
    var mouse_x = client_x - rect.left - container.clientLeft;
    var mouse_y = client_y - rect.top - container.clientTop;

    //the diagram point under the mouse, in diagram coordinates (as in zoomToFit). The scroll
    //position is the one the stage is drawn with (see Editor/size.js).
    var offset = size.getStageOffset();
    var point_x = (size.scrollX + mouse_x - offset.x) / old_zoom;
    var point_y = (size.scrollY + mouse_y - offset.y) / old_zoom;

    //the scroll position is rounded to whole pixels, and the next zoom-in step would enlarge that
    //error: while the mouse and the scroll position stay where the last step left them (in one
    //wheel gesture), the exact point of the last step is used
    var last = zoom.lastWheelPoint;
    if (
      last &&
      last.mouseX === mouse_x &&
      last.mouseY === mouse_y &&
      last.scrollX === size.scrollX &&
      last.scrollY === size.scrollY &&
      last.offsetX === offset.x &&
      last.offsetY === offset.y &&
      last.zoom === old_zoom
    ) {
      point_x = last.x;
      point_y = last.y;
    }

    //the culling's cached bounding boxes are in layer coordinates, without the zoom: they stay valid
    editor.culling.viewportChange(function () {
      zoom.scale(new_zoom, new_zoom);
    });

    var scroll_x = offset.x + point_x * new_zoom - mouse_x;
    var scroll_y = offset.y + point_y * new_zoom - mouse_y;

    //the diagram area grows if it is too small to scroll there (and redraws the grid then)
    size.resizeStage(scroll_x + container.clientWidth, scroll_y + container.clientHeight);

    container.scrollLeft = Math.max(Math.round(scroll_x), 0);
    container.scrollTop = Math.max(Math.round(scroll_y), 0);

    //moves the stage at once, without waiting for the scroll event
    size.updateViewport();

    zoom.lastWheelPoint = {
      x: point_x,
      y: point_y,
      mouseX: mouse_x,
      mouseY: mouse_y,
      scrollX: size.scrollX,
      scrollY: size.scrollY,
      offsetX: offset.x,
      offsetY: offset.y,
      zoom: zoom.x,
    };
  },

  //Command + mouse wheel on a Mac, Ctrl + mouse wheel on other systems (also two-finger scroll
  //on a trackpad with that key) zooms around the mouse position, in place of the browser's own
  //page zoom there. The wheel alone, and the wheel during a mouse action (dragging, resizing,
  //drawing a line), still scrolls.
  enableWheelZoom: function () {
    var zoom = this;
    var editor = zoom.editor;
    var container = editor.size.container;

    var zoom_key = get_wheel_zoom_key();

    //one wheel event zooms by exp(-delta * speed), with delta in pixels: 100 pixels, one notch
    //of a mouse wheel in most browsers, zoom by about 18 %. Larger deltas (fast scrolling with
    //acceleration) count as 100.
    var speed = 0.002;
    var max_delta = 100;

    //the wheel events of one animation frame zoom together, around the last mouse position
    var pending = null;

    container.addEventListener(
      "wheel",
      function (e) {
        if (!e[zoom_key] || editor.isAction()) return;

        //no scrolling, and no page zoom of the browser (Ctrl + wheel)
        e.preventDefault();

        var delta = e.deltaY;
        if (e.deltaMode === 1) {
          //lines (Firefox)
          delta *= 16;
        } else if (e.deltaMode === 2) {
          //pages
          delta *= container.clientHeight;
        }
        delta = Math.min(Math.max(delta, -max_delta), max_delta);

        if (!pending) {
          pending = { delta: 0 };
          requestAnimationFrame(function () {
            var wheel = pending;
            pending = null;

            //the editor was closed
            if (!container.isConnected) return;

            zoom.zoomAt(Math.exp(-wheel.delta * speed), wheel.clientX, wheel.clientY);
          });
        }

        pending.delta += delta;
        pending.clientX = e.clientX;
        pending.clientY = e.clientY;
      },
      //preventDefault needs a listener that is not passive
      { passive: false },
    );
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
