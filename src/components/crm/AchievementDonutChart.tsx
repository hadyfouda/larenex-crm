import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";

/** The recharts donut inside AchievementDonut. Its own module so recharts loads after the card paints. */
export function AchievementDonutChart({ achieved, achievedColor, remainingColor }: { achieved: number; achievedColor: string; remainingColor: string }) {
  const data = [
    { name: "Achieved", value: achieved },
    { name: "Remaining", value: 100 - achieved },
  ];
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie data={data} dataKey="value" innerRadius="57%" outerRadius="100%" startAngle={90} endAngle={-270} stroke="#fff" strokeWidth={2} isAnimationActive={false}>
          <Cell fill={achievedColor} />
          <Cell fill={remainingColor} />
        </Pie>
      </PieChart>
    </ResponsiveContainer>
  );
}
