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

  //Zooming out goes to 0.3, and further for a diagram that does not fit into the editor there:
  //to half the zoom that fits it, but not below 0.02 (see getMin). Zooming in goes to 4: the
  //stage covers only the visible part (Editor/size.js), so a larger zoom costs no memory.
  //(The limits were 0.3 and 2.5.)
  zoom.min = 0.3;
  zoom.lowest = 0.02;
  zoom.max = 4;
};

Zoom.prototype = {
  //one step in or out, around the middle of the visible part (it zoomed around the diagram's top
  //left corner, so zooming out moved the content there)
  zoomIn: function () {
    var zoom = this;
    zoom.zooming(1);
  },

  zoomOut: function () {
    var zoom = this;
    zoom.zooming(-1);
  },

  //the smallest zoom: zoom.min, or half the zoom at which the whole diagram fits, if smaller
  getMin: function () {
    var zoom = this;
    var container = zoom.editor.size.container;

    var bounds = zoom.getDiagramBounds();
    if (!bounds || !container.clientWidth || !container.clientHeight) return zoom.min;

    var fit = Math.min(
      container.clientWidth / Math.max(bounds.x2 - bounds.x1, 1),
      container.clientHeight / Math.max(bounds.y2 - bounds.y1, 1),
    );
    return Math.max(Math.min(zoom.min, Math.floor((fit / 2) * 100) / 100), zoom.lowest);
  },

  //the middle of the visible part, in client coordinates (as in a mouse event)
  getViewCenter: function () {
    var container = this.editor.size.container;
    var rect = container.getBoundingClientRect();
    return {
      x: rect.left + container.clientLeft + container.clientWidth / 2,
      y: rect.top + container.clientTop + container.clientHeight / 2,
    };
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
    new_zoom = Math.min(Math.max(new_zoom, zoom.getMin()), zoom.max);

    zoom.scale(new_zoom, new_zoom);

    //the diagram's top left corner in the scrolled area (see Editor/size.js), with no stage offset
    //(a zoom out can have left one, see zoomTo)
    size.setStageOffset(0, 0);
    container.scrollLeft = Math.max(Math.round(bounds.x1 * new_zoom - padding), 0);
    container.scrollTop = Math.max(Math.round(bounds.y1 * new_zoom - padding), 0);

    //scale kept the area for the old scroll position: now only what the new one needs
    size.fitExtent();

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

  //1:1, around the middle of the visible part
  zoomTo100: function () {
    var zoom = this;
    var center = zoom.getViewCenter();
    zoom.zoomTo(1, center.x, center.y);
  },

  //multiplies the zoom by the factor (the mouse wheel), see zoomTo
  zoomAt: function (factor, client_x, client_y) {
    var zoom = this;
    zoom.zoomTo(zoom.x * factor, client_x, client_y);
  },

  //sets the zoom (kept in the allowed range) so that the diagram point at the position
  //(client_x, client_y), as in a mouse event, stays where it is
  zoomTo: function (new_zoom, client_x, client_y) {
    var zoom = this;
    var editor = zoom.editor;
    var size = editor.size;
    var container = size.container;

    var old_zoom = zoom.x;
    new_zoom = Math.min(Math.max(new_zoom, zoom.getMin()), zoom.max);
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
      //not drawn yet: the position is still the old one
      // zoom.scale(new_zoom, new_zoom);
      zoom.scale(new_zoom, new_zoom, true);
    });

    //where the diagram's origin has to be in the visible part to keep the point in place. The
    //scroll position can't go below 0: when the origin has to be inside the visible part (zoomed
    //out further than the part of the diagram left of or above the point), the stage offset puts
    //it there. Before, the scroll position stopped at 0 and the content slid to the top left.
    var origin_x = mouse_x - point_x * new_zoom;
    var origin_y = mouse_y - point_y * new_zoom;
    var scroll_x = Math.max(-origin_x, 0);
    var scroll_y = Math.max(-origin_y, 0);

    //the diagram area grows if it is too small to scroll there (and redraws the grid then)
    size.resizeStage(scroll_x + container.clientWidth, scroll_y + container.clientHeight);

    size.setStageOffset(Math.round(Math.max(origin_x, 0)), Math.round(Math.max(origin_y, 0)));
    container.scrollLeft = Math.round(scroll_x);
    container.scrollTop = Math.round(scroll_y);

    //scale kept the area for the old scroll position: now only what the new one needs
    size.fitExtent();

    //moves the stage at once, without waiting for the scroll event
    size.updateViewport();

    //draws the new zoom and position together, and at once: the wheel zooms in an animation frame, and
    //updateViewport (batchDraw) draws only in the next one. Until then the diagram was seen with the new
    //zoom at the old position, as a ghost beside the real one.
    editor.culling.viewportChange(function () {
      editor.getStage().draw();
    });

    var new_offset = size.getStageOffset();
    zoom.lastWheelPoint = {
      x: point_x,
      y: point_y,
      mouseX: mouse_x,
      mouseY: mouse_y,
      scrollX: size.scrollX,
      scrollY: size.scrollY,
      offsetX: new_offset.x,
      offsetY: new_offset.y,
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

    var zoom_x = zoom.x;

    var zoom_step = zoom.step;
    if (step) zoom_step = step;

    //rounded to 2 decimals: adding 0.1 drifts (fifteen steps from 1 give 2.5000000000000013),
    //so scale refused the last step and zoom-in stopped below the limit. zoomTo keeps it in the
    //allowed range, so that a zoom between the steps (after the mouse wheel) reaches the limit.
    var new_x = Math.round((zoom_x + zoom_step * zoom_direction) * 100) / 100;

    var center = zoom.getViewCenter();
    zoom.zoomTo(new_x, center.x, center.y);
  },

  scale: function (new_x, new_y, is_refresh_not_needed) {
    var zoom = this;
    var editor = zoom.editor;

    if (!new_x) new_x = zoom.x;

    if (!new_y) new_y = zoom.y;

    var min = zoom.getMin();
    if (new_x > zoom.max || new_y > zoom.max) {
      return;
    } else if (new_x < min || new_y < min) {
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
