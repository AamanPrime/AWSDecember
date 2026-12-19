permit(principal is Volunteer, action in [Action::"ask", Action::"cancel", Action::"help", Action::"advise"],
       resource is Shift) when { context.own };

permit(principal is Caretaker, action in [Action::"update", Action::"withdraw", Action::"decline", Action::"arrive"],
       resource is Shift) when { context.assigned };

permit(principal is Caretaker, action == Action::"accept", resource is Shift)
when { context.assigned && context.fresh && context.suitable };
