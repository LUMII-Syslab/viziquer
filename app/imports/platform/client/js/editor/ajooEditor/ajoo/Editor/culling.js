// Viewport culling: draws only the diagram elements that are at least partly visible.
//
// The stage covers only the visible part of the scene (see size.js), but Konva still draws every
// shape on each redraw, and each scroll step redraws everything. Here the containers that hold the
// diagram elements (and the grid lines) skip the children whose bounding box is outside the visible
// area, both on the scene canvas and on the hit canvas.
//
// A bounding box is expensive to compute (it walks through all the texts of an element), so each
// child's box is cached in the coordinates of its layer, that is without the zoom (the layer's
// scale) and the scroll offset (the stage's position). The cache of a layer is dropped whenever
// the layer may have changed: every attribute change of a Konva node requests layer.batchDraw()
// (Konva.autoDrawEnabled, on by default), and the editor calls layer.draw() or batchDraw() itself
// after its changes. Scrolling and resizing the stage change only the visible area: size.js does
// them inside culling.viewportChange(), which keeps the cache.
//
// Drawing into another canvas than the layer's own, as the image exports and Konva's node caching
// do, draws all children.

//a style value as a number: the configuration stores some numbers as strings
function to_number(value) {
  var number = Number(value);
  return isFinite(number) ? number : 0;
}

var Culling = function (editor) {
  var culling = this;
  culling.editor = editor;

  //set to false to draw everything (e.g. for comparing)
  culling.enabled = true;

  //added to each side of the visible area, in layer coordinates: covers the hit regions of lines,
  //which are wider than the lines, antialiasing and text drawn slightly outside its box
  culling.margin = 16;

  culling.isViewportChange = false;
  culling.generation = 0;

  //the layers whose children are the elements
  _.each(["GridLayer", "SwimlaneLayer", "ShapesLayer"], function (name) {
    var layer = editor.getLayer(name);
    culling.watchLayer(layer);
    culling.cullChildren(layer);
  });

  //the layers whose groups hold the elements: DragGroup (the selected boxes) and the groups of the
  //lines connected to them
  _.each(["DragLayer", "DrawingLayer"], function (name) {
    var layer = editor.getLayer(name);
    culling.watchLayer(layer);
    _.each(layer.getChildren(), function (group) {
      culling.cullChildren(group);
    });
  });
};

Culling.prototype = {
  //runs fn, which changes only the visible area (stage position or size), without dropping the
  //cached bounding boxes
  viewportChange: function (fn) {
    var culling = this;

    var was_viewport_change = culling.isViewportChange;
    culling.isViewportChange = true;

    try {
      return fn();
    } finally {
      culling.isViewportChange = was_viewport_change;
    }
  },

  //drops the cached bounding boxes of the layer's elements
  invalidate: function (layer) {
    var culling = this;
    culling.generation++;
    layer.cullingGeneration = culling.generation;
  },

  watchLayer: function (layer) {
    var culling = this;
    var layer_proto = Konva.Layer.prototype;

    culling.invalidate(layer);

    layer.batchDraw = function () {
      if (!culling.isViewportChange) {
        culling.invalidate(this);
      }

      return layer_proto.batchDraw.apply(this, arguments);
    };

    layer.draw = function () {
      //batchDraw() draws in the next animation frame by calling draw() while _waitingForDraw is set
      //(Konva 8): the cache was already dropped when that draw was requested, if it had to be
      if (!culling.isViewportChange && !this._waitingForDraw) {
        culling.invalidate(this);
      }

      return layer_proto.draw.apply(this, arguments);
    };
  },

  //the visible area in the coordinates of the layer, with the margin
  getVisibleRect: function (layer) {
    var culling = this;
    var stage = layer.getStage();

    var transform = layer.getAbsoluteTransform().copy().invert();
    var p1 = transform.point({ x: 0, y: 0 });
    var p2 = transform.point({ x: stage.width(), y: stage.height() });

    var margin = culling.margin;

    return {
      x1: Math.min(p1.x, p2.x) - margin,
      y1: Math.min(p1.y, p2.y) - margin,
      x2: Math.max(p1.x, p2.x) + margin,
      y2: Math.max(p1.y, p2.y) + margin,
    };
  },

  //the bounding box {x1, y1, x2, y2} of the node, in the coordinates given by parent_transform
  //(from the layer to the node's parent), or null if nothing of it is visible.
  //Konva's getClientRect computes the same, but it adds the attribute values with +, and the styles
  //from the configuration often hold numbers as strings (strokeWidth: "2"): "150" + "2" made a box
  //over a million pixels wide. Clipping is ignored, which can only make the box larger.
  getBounds: function (node, parent_transform) {
    var culling = this;

    if (!node.visible()) {
      return null;
    }

    var transform = parent_transform.copy().multiply(node.getTransform());

    var children = node.children;
    if (children) {
      var bounds = null;
      for (var i = 0; i < children.length; i++) {
        var child_bounds = culling.getBounds(children[i], transform);
        if (!child_bounds) {
          continue;
        }

        if (!bounds) {
          bounds = child_bounds;
        } else {
          bounds.x1 = Math.min(bounds.x1, child_bounds.x1);
          bounds.y1 = Math.min(bounds.y1, child_bounds.y1);
          bounds.x2 = Math.max(bounds.x2, child_bounds.x2);
          bounds.y2 = Math.max(bounds.y2, child_bounds.y2);
        }
      }

      return bounds;
    }

    var self_rect = node.getSelfRect();
    var x1 = to_number(self_rect.x);
    var y1 = to_number(self_rect.y);
    var x2 = x1 + to_number(self_rect.width);
    var y2 = y1 + to_number(self_rect.height);

    var pad = 0;
    if (node.hasStroke()) {
      pad += to_number(node.strokeWidth()) / 2;
    }

    if (node.hasShadow()) {
      var shadow_x = to_number(node.shadowOffsetX());
      var shadow_y = to_number(node.shadowOffsetY());

      x1 += Math.min(shadow_x, 0);
      x2 += Math.max(shadow_x, 0);
      y1 += Math.min(shadow_y, 0);
      y2 += Math.max(shadow_y, 0);

      pad += to_number(node.shadowBlur());
    }

    x1 -= pad;
    y1 -= pad;
    x2 += pad;
    y2 += pad;

    var corners = [
      transform.point({ x: x1, y: y1 }),
      transform.point({ x: x2, y: y1 }),
      transform.point({ x: x1, y: y2 }),
      transform.point({ x: x2, y: y2 }),
    ];

    return {
      x1: Math.min(corners[0].x, corners[1].x, corners[2].x, corners[3].x),
      y1: Math.min(corners[0].y, corners[1].y, corners[2].y, corners[3].y),
      x2: Math.max(corners[0].x, corners[1].x, corners[2].x, corners[3].x),
      y2: Math.max(corners[0].y, corners[1].y, corners[2].y, corners[3].y),
    };
  },

  //replaces Konva's Container._drawChildren (Konva 8.4.2) of the container
  cullChildren: function (container) {
    var culling = this;
    var draw_children = Konva.Container.prototype._drawChildren;

    container._drawChildren = function (drawMethod, canvas, top) {
      var layer = this.getLayer();

      //drawing into the layer's own canvases; a draw requested with batchDraw() can still come
      //after the editor was closed and the stage destroyed
      var is_own_canvas =
        layer &&
        layer.getStage() &&
        (canvas === layer.getCanvas() || canvas === layer.hitCanvas);

      //Konva's own drawing handles clipping and composition
      var has_clip =
        this.clipFunc() || (this.clipWidth() && this.clipHeight());
      var has_composition =
        this.globalCompositeOperation() !== "source-over" &&
        drawMethod === "drawScene";

      if (
        !culling.enabled ||
        top ||
        !is_own_canvas ||
        has_clip ||
        has_composition
      ) {
        return draw_children.call(this, drawMethod, canvas, top);
      }

      var visible = culling.getVisibleRect(layer);
      var generation = layer.cullingGeneration;

      //from the layer to this container (the drag offset of DragGroup)
      var container_transform;

      var children = this.children || [];
      for (var i = 0; i < children.length; i++) {
        var child = children[i];

        //generations are unique across layers, so a child moved to another layer gets a new box
        if (child.cullingGeneration !== generation) {
          if (!container_transform) {
            container_transform = this.getAbsoluteTransform(layer);
          }

          child.cullingBounds = culling.getBounds(child, container_transform);
          child.cullingGeneration = generation;
        }

        //nothing of it is visible
        var bounds = child.cullingBounds;
        if (!bounds) {
          continue;
        }

        if (
          bounds.x1 > visible.x2 ||
          bounds.y1 > visible.y2 ||
          bounds.x2 < visible.x1 ||
          bounds.y2 < visible.y1
        ) {
          continue;
        }

        child[drawMethod](canvas, top);
      }
    };
  },
};

export default Culling;
