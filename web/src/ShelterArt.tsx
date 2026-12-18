// Small architectural illustrations distinguish simulated sites without
// implying that we have photographed or visited the locations.
export default function ShelterArt({ id }: { id: string }) {
  const index = ['B', 'E', 'C', 'A', 'J', 'K', 'F', 'G', 'H', 'D'].indexOf(id) % 4
  const [sky, light, dark, roof, leaf, shade] = [
    ['#f9e8ce', '#f8d2a3', '#df9165', '#ac5538', '#799362', '#465f4a'],
    ['#e0eee5', '#fff7d8', '#a6bda3', '#517e73', '#729e75', '#275951'],
    ['#dfeef4', '#f4ece0', '#a5bbcf', '#496684', '#6b9786', '#385f60'],
    ['#eee5db', '#f5dcbc', '#cc9273', '#92504a', '#a39a54', '#546438'],
  ][index]
  return (
    <svg className="art" viewBox="0 0 100 88" aria-hidden="true">
      <rect width="100" height="88" fill={sky} />
      <circle cx={index % 2 ? 24 : 76} cy="20" r="12" fill="#fffbea" />
      <path d="M-2 51V36H9v-4h12v11h45v-5h10v-7h15v12h12v30H-2" fill={dark} opacity=".27" />
      <path d="M0 68q24-10 52 0t50-5v25H0" fill={leaf} />
      <g fill="none" stroke={shade} strokeWidth="1" strokeLinecap="round">
        <path d="M13 17q3-1 4.5 2 2-3 5-2M23 11q2 0 3 1.5Q27 11 29 11" />
      </g>
      <rect x="16" y="42" width="70" height="32" fill={dark} />
      <path d="M13 43h76l-8-11H21Z" fill={roof} />
      <path d="M17 44h68v3H17Z" fill={shade} opacity=".3" />
      {index === 1 || index === 3 ? (
        <g>
          <rect x="25" y="23" width="48" height="51" fill={light} />
          <path d="M25 24h10v50H25Z" fill={dark} />
          <path d="M22 21h54v4H22zM21 43h55v3H21Z" fill={roof} />
          {[29, 41, 53, 65].map((x) => (
            <path key={x} d={`M${x} 30h5v9h-5Z`} fill={shade} />
          ))}
          <path d="M42 49h16v25H42Z" fill={shade} />
          <path d="M38 49h24v4H38Z" fill={roof} />
        </g>
      ) : (
        <g>
          <path d="M31 74V34l19-14 19 14v40Z" fill={light} />
          <path d="M28 36l22-17 22 17" fill="none" strokeWidth="4" stroke={roof} />
          <circle cx="50" cy="34" r="4" fill={roof} />
          <path d="M42 74V57a8 8 0 0 1 16 0v17Z" fill={shade} />
          <path d="M31 45h38v3H31Z" fill={dark} />
        </g>
      )}
      {[21, 33, 62, 74].map((x) => (
        <g key={x}>
          <rect x={x} y="52" width="6" height="11" fill={shade} />
          <path d={`M${x - 1} 63h8`} stroke={light} strokeWidth="2" />
        </g>
      ))}
      <path d="M40 74h20l14 14H26Z" fill="#f9f0dc" />
      <path d="M36 73h28v3H36Z" fill={dark} />
      {[9, 89, 97].map((x, i) => (
        <g key={x} transform={`translate(${x} ${i === 2 ? 52 : i === 0 ? 40 : 35})`}>
          <ellipse rx={i === 1 ? 8 : 11} ry={i === 2 ? 16 : 21} cy="8" fill={i === 0 ? leaf : shade} />
          <path d="M0 -5v48M0 10l-6-7M0 21l6-8" fill="none" stroke="#323e36" strokeWidth="1.6" />
        </g>
      ))}
      <path d="M0 69q9-9 18 0 7-7 13 1t10 6H0M61 77q3-10 13-8 6-11 17-3l9 6v5" fill={leaf} />
      <path d="M0 88V74q11-8 20 0 7-6 16 3L25 88M100 88V70q-9-5-17 4-11-4-17 5L78 88" fill={shade} />
      {index === 2 && <path d="M0 81q17-2 32 0t40 0 28 0v7H0" fill="#87b3ca" />}
    </svg>
  )
}
