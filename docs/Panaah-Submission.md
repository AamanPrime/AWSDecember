# Panaah

**Keeping families together on Delhi’s coldest nights**

Aaman Sheikh · AWS × WeMakeDevs Winter Hacks 2026

On 17 December 2026, two shelters at Nehru Place each listed 50 places. One reported **67 people** overnight. The other reported **16**. For a volunteer helping a family of four, the question is simple: **Where can they stay together tonight?**

I built Panaah for Delhi’s winter outreach volunteers. On a phone, a volunteer can describe a family’s needs in **Hindi or English**, search 383 shelter records and compare up to three nearby options. Panaah distinguishes reported counts from estimates and shows walking or driving times so volunteers can choose a destination and a backup.

## What changes when teams plan together?

In a controlled simulation, three families of 3, 8 and 9 needed shelter. The nearest shelter had 8 places and the other had 16. Sending the first two families to their nearest options left 5 places at one shelter and 8 at the other. Neither could fit the family of 9. Panaah suggested the first family travel 952 metres farther, leaving the smaller shelter free for the family of 8.

**11 of 20** people matched with nearest-first planning. **20 of 20** matched with Panaah, using the same capacity and keeping every family together.

## How AWS keeps volunteers in sync

Panaah runs in the **AWS Mumbai Region**. Amazon API Gateway connects volunteers to a Go API on AWS Lambda. A Python Lambda reads Delhi Shelter Board reports on demand. Amazon DynamoDB caches the report and updates incoming demand in the same transaction that saves a signed-in volunteer’s journey. If two teams plan for the same last few places, Panaah prompts one to replan.

[Open Panaah](https://tu6p5540n7.execute-api.ap-south-1.amazonaws.com/) · [Try the Simulation Lab](https://tu6p5540n7.execute-api.ap-south-1.amazonaws.com/?lab=1) · [DUSIB occupancy report](https://delhishelterboard.in/occupancy-report/)

**AI assistance:** OpenCode with GPT-6.3 Astra for research, coding, testing, documentation and demo preparation.
