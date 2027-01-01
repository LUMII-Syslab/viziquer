var Panning = function (editor) {
  var panning = this;
  panning.editor = editor;

  panning.isEnabled = false;
};

Panning.prototype = {
  isPanningEnabled: function () {
    var panning = this;
    return panning.isEnabled;
  },

  enablePanning: function () {
    var panning = this;
    panning.switchPanningMode(true);
  },

  disablePanning: function () {
    var panning = this;
    panning.switchPanningMode(false);
  },

  switchPanningMode: function (val) {
    var panning = this;
    panning.isEnabled = val;
  },
};

var PanningDrag = function (editor) {
  var panningDrag = this;
  panningDrag.editor = editor;

  //set when the mouse has moved: until then it can be a click
  panningDrag.isMoved = false;
};

//Dragging the empty canvas scrolls it (see Editor/size.js), as far as the scroll bars do. (It moved the
//stage, which was also possible beyond the diagram's origin: elements put there would be out of reach for
//the scroll bars and the exports.)
PanningDrag.prototype = {
  startDragging: function (x, y) {
    var panningDrag = this;
    var container = panningDrag.editor.size.container;

    panningDrag.state = {
      x: x,
      y: y,
      scrollLeft: container.scrollLeft,
      scrollTop: container.scrollTop,
    };
  },

  //x, y: the mouse position in client coordinates, which can also be outside the canvas
  dragging: function (x, y) {
    var panningDrag = this;
    var container = panningDrag.editor.size.container;
    var state = panningDrag.state;

    var delta_x = x - state.x;
    var delta_y = y - state.y;

    //the same distance as for a selection rectangle
    var drag_distance = 3;
    if (
      !panningDrag.isMoved &&
      Math.abs(delta_x) <= drag_distance &&
      Math.abs(delta_y) <= drag_distance
    ) {
      return;
    }
    panningDrag.isMoved = true;

    var old_left = container.scrollLeft;
    var old_top = container.scrollTop;
    container.scrollLeft = state.scrollLeft - delta_x;
    container.scrollTop = state.scrollTop - delta_y;

    //not if everything is visible and there is nothing to scroll
    if (container.scrollLeft !== old_left || container.scrollTop !== old_top) {
      container.style.cursor = "grabbing";
    }
  },

  finishDragging: function () {
    var panningDrag = this;
    panningDrag.editor.size.container.style.cursor = "";
  },
};

export { Panning, PanningDrag };
