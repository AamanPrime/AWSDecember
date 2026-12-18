"""Synthetic authorization cases for a family requesting wheelchair access.

Run with Python 3 and cedarpy. The backend must supply trusted identities and
shelter attributes; the field volunteer must never be able to set either.
"""
from cedarpy import is_authorized


POLICY = """
permit (
    principal is Caretaker,
    action == Action::"confirm",
    resource is Shelter
) when {
    principal.assigned == resource &&
    resource.families &&
    resource has wheelchairAccess && resource.wheelchairAccess &&
    resource.confirmedUntil > context.now
};
"""


def check(actor, shelter, **attrs):
    site = {"type": "Shelter", "id": shelter}
    staff = {"type": "Caretaker", "id": "test-staff"}
    entities = [
        {"uid": staff, "parents": [], "attrs": {
            "assigned": {"__entity": {"type": "Shelter", "id": "A"}}
        }},
        {"uid": site, "parents": [], "attrs": attrs},
    ]
    request = {"principal": actor, "action": 'Action::"confirm"',
               "resource": site, "context": {"now": 100}}
    return is_authorized(request, POLICY, entities).allowed


if __name__ == "__main__":
    staff = 'Caretaker::"test-staff"'
    good = dict(families=True, wheelchairAccess=True, confirmedUntil=101)
    cases = [
        ("assigned caretaker", staff, "A", good, True),
        ("volunteer", 'Volunteer::"test-volunteer"', "A", good, False),
        ("wrong shelter", staff, "B", good, False),
        ("stale update", staff, "A", dict(good, confirmedUntil=100), False),
        ("incompatible", staff, "A", dict(good, families=False), False),
        ("no wheelchair access", staff, "A", dict(good, wheelchairAccess=False), False),
        ("unknown access", staff, "A", dict(families=True, confirmedUntil=101), False),
    ]
    for label, actor, site, attrs, expected in cases:
        if check(actor, site, **attrs) != expected:
            raise AssertionError(label)
        print("PASS:", label, "->", "allow" if expected else "deny")
